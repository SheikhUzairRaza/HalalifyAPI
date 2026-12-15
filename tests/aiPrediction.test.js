import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getPredictionUniverse, REQUIRED_PREDICTION_SESSIONS } from '../src/config/predictionUniverse.js';
import {
  MARKET_PREDICTION_CONTRACT_VERSION,
  assembleMarketPredictionPayload,
  validateAiPredictionResponse,
  requestMarketPredictions,
  formatPublicPredictionResponse,
  getLatestMarketPredictions,
} from '../src/services/aiPrediction.service.js';
import { ApiResponse } from '../src/utils/index.js';

const buildFixtureData = (sessionCount = REQUIRED_PREDICTION_SESSIONS) => {
  const universe = getPredictionUniverse();
  const sessions = Array.from({ length: sessionCount }, (_, idx) =>
    new Date(Date.UTC(2026, 8, 1 + idx)).toISOString().slice(0, 10)
  );
  const verifiedAt = '2026-12-04T21:15:00.000Z';
  const stockRows = [];
  const spyRowsByDate = new Map();
  const stockMetadataByTicker = new Map();

  universe.tickers.forEach((ticker, idx) => {
    stockMetadataByTicker.set(ticker, {
      id: `00000000-0000-4000-8000-${String(idx + 1).padStart(12, '0')}`,
      ticker,
      name: `${ticker} Corp.`,
      sector: 'Technology',
    });
  });

  sessions.forEach((date, sessionIdx) => {
    spyRowsByDate.set(date, {
      date,
      adjusted_close: 500 + sessionIdx,
      verified_at: verifiedAt,
    });

    universe.tickers.forEach((ticker, tickerIdx) => {
      stockRows.push({
        ticker,
        date,
        adjusted_close: 100 + tickerIdx + sessionIdx * 0.5,
        volume: 1000000 + sessionIdx * 100,
        verified_at: verifiedAt,
      });
    });
  });

  return {
    universe,
    sessions,
    verifiedAt,
    stockRows,
    spyRowsByDate,
    priorSpyRow: { date: '2026-08-31', adjusted_close: 499 },
    stockMetadataByTicker,
  };
};

const buildValidAiResponse = (requestPayload) => ({
  contract_version: requestPayload.contract_version,
  request_id: '3ec63c74-fba2-4ba4-9748-c9df51067778',
  generated_at: '2026-12-04T21:15:02Z',
  as_of_session: requestPayload.as_of_session,
  data_cutoff: 'after_close',
  horizon_trading_sessions: 20,
  model_validation_status: 'development',
  models: {
    return: 'return-predictor-v1',
    risk: 'risk-predictor-v1',
  },
  universe: {
    version: requestPayload.universe.version,
    peer_count: requestPayload.universe.tickers.length,
  },
  predictions: requestPayload.universe.tickers.map((ticker, idx) => ({
    ticker,
    return_class: idx % 3 === 0 ? 'Higher' : idx % 3 === 1 ? 'Middle' : 'Lower',
    return_probabilities: {
      Lower: 0.3,
      Middle: 0.4,
      Higher: 0.3,
    },
    return_rank_score: 0.5 - idx * 0.01,
    return_rank: requestPayload.universe.tickers.length - idx,
    risk_class: idx % 3 === 0 ? 'Low' : idx % 3 === 1 ? 'Medium' : 'High',
    risk_probabilities: {
      Low: 0.45,
      Medium: 0.35,
      High: 0.2,
    },
  })),
});

describe('AI Market Prediction Integration (market-prediction-v1)', () => {
  it('assembles a valid 50-ticker x 61-session payload with truthful provenance and SPY returns', () => {
    const fixture = buildFixtureData(61);
    const payload = assembleMarketPredictionPayload(fixture);

    assert.equal(payload.contract_version, MARKET_PREDICTION_CONTRACT_VERSION);
    assert.equal(payload.universe.version, 'research-universe-v1');
    assert.equal(payload.universe.tickers.length, 50);
    assert.equal(payload.bars.length, 50 * 61);
    assert.equal(payload.benchmark.ticker, 'SPY');
    assert.equal(payload.benchmark.returns.length, 61);
    assert.ok(Math.abs(payload.benchmark.returns[0].return - (500 / 499 - 1)) < 1e-12);
    assert.deepEqual(Object.keys(payload.bars[0]).sort(), [
      'adjusted_close',
      'session_date',
      'ticker',
      'volume',
    ]);
    assert.equal(payload.provenance.provider, 'alpaca');
    assert.equal(payload.provenance.feed, 'sip');
    assert.equal(payload.provenance.adjustment, 'all');
    assert.equal(payload.provenance.price_basis, 'all_adjusted_close');
    assert.equal(payload.provenance.available_at, fixture.verifiedAt);
    for (let i = 1; i < payload.bars.length; i += 1) {
      assert.ok(
        payload.bars[i].session_date >= payload.bars[i - 1].session_date,
        'bars must be sorted chronologically by session_date'
      );
    }
  });

  it('allows null first SPY return when prior SPY bar is unavailable', () => {
    const fixture = buildFixtureData(61);
    const payload = assembleMarketPredictionPayload({ ...fixture, priorSpyRow: null });

    assert.equal(payload.benchmark.returns[0].return, null);
    assert.ok(Number.isFinite(payload.benchmark.returns[1].return));
  });

  it('rejects missing history (<61 sessions) with 503 PREDICTION_INPUT_UNAVAILABLE', () => {
    const fixture = buildFixtureData(60);

    assert.throws(
      () => assembleMarketPredictionPayload(fixture),
      (err) => err.statusCode === 503 && err.code === 'PREDICTION_INPUT_UNAVAILABLE'
    );
  });

  it('rejects incomplete stock panel (missing single ticker/session bar) with 422 PREDICTION_INPUT_INVALID', () => {
    const fixture = buildFixtureData(61);
    fixture.stockRows.pop();

    assert.throws(
      () => assembleMarketPredictionPayload(fixture),
      (err) => err.statusCode === 422 && err.code === 'PREDICTION_INPUT_INVALID'
    );
  });

  it('rejects unverified rows (missing verified_at) with 503 PREDICTION_INPUT_UNAVAILABLE', () => {
    const fixture = buildFixtureData(61);
    fixture.stockRows[0].verified_at = null;

    assert.throws(
      () => assembleMarketPredictionPayload(fixture),
      (err) => err.statusCode === 503 && err.code === 'PREDICTION_INPUT_UNAVAILABLE'
    );
  });

  it('rejects AI contract mismatch with 502 AI_CONTRACT_MISMATCH', () => {
    const fixture = buildFixtureData(61);
    const payload = assembleMarketPredictionPayload(fixture);
    const badRes = { ...buildValidAiResponse(payload), contract_version: 'market-prediction-v99' };

    assert.throws(
      () => validateAiPredictionResponse(badRes, payload),
      (err) => err.statusCode === 502 && err.code === 'AI_CONTRACT_MISMATCH'
    );
  });

  it('rejects malformed AI responses (duplicate ranks and invalid probability sums) with 502 AI_RESPONSE_INVALID', () => {
    const fixture = buildFixtureData(61);
    const payload = assembleMarketPredictionPayload(fixture);

    const dupRankRes = buildValidAiResponse(payload);
    dupRankRes.predictions[1].return_rank = dupRankRes.predictions[0].return_rank;
    assert.throws(
      () => validateAiPredictionResponse(dupRankRes, payload),
      (err) => err.statusCode === 502 && err.code === 'AI_RESPONSE_INVALID'
    );

    const badProbRes = buildValidAiResponse(payload);
    badProbRes.predictions[0].risk_probabilities = { Low: 0.6, Medium: 0.6, High: 0.1 };
    assert.throws(
      () => validateAiPredictionResponse(badProbRes, payload),
      (err) => err.statusCode === 502 && err.code === 'AI_RESPONSE_INVALID'
    );
  });

  it('maps AI timeout, 422, and 503 model-unavailable failures cleanly without inventing fallbacks', async () => {
    const fixture = buildFixtureData(61);
    const payload = assembleMarketPredictionPayload(fixture);

    await assert.rejects(
      () =>
        requestMarketPredictions(payload, {
          httpClient: {
            post: async () => {
              throw new Error('timeout of 15000ms exceeded');
            },
          },
        }),
      (err) => err.statusCode === 503 && err.code === 'AI_SERVICE_UNAVAILABLE'
    );

    await assert.rejects(
      () =>
        requestMarketPredictions(payload, {
          httpClient: {
            post: async () => {
              const e = new Error('Unprocessable Entity');
              e.response = { status: 422, data: { detail: 'Invalid panel' } };
              throw e;
            },
          },
        }),
      (err) => err.statusCode === 422 && err.code === 'PREDICTION_INPUT_INVALID'
    );

    await assert.rejects(
      () =>
        requestMarketPredictions(payload, {
          httpClient: {
            post: async () => {
              const e = new Error('Model Unavailable');
              e.response = {
                status: 503,
                headers: { 'x-ai-error-code': 'MODEL_UNAVAILABLE' },
                data: {
                  contract_version: 'market-prediction-v1',
                  request_id: 'req-1',
                  error: { code: 'MODEL_UNAVAILABLE', message: 'Prediction models are unavailable' },
                },
              };
              throw e;
            },
          },
        }),
      (err) => err.statusCode === 503 && err.code === 'MODEL_UNAVAILABLE'
    );

    await assert.rejects(
      () =>
        requestMarketPredictions(payload, {
          httpClient: {
            post: async () => {
              const e = new Error('Input Unavailable');
              e.response = {
                status: 503,
                headers: { 'x-ai-error-code': 'INPUT_UNAVAILABLE' },
                data: {
                  contract_version: 'market-prediction-v1',
                  request_id: 'req-2',
                  error: { code: 'INPUT_UNAVAILABLE', message: 'Verified serving-data basis is unavailable' },
                },
              };
              throw e;
            },
          },
        }),
      (err) => err.statusCode === 503 && err.code === 'PREDICTION_INPUT_UNAVAILABLE'
    );
  });

  it('maps validated AI output into the public ApiResponse shape with Experimental model label and no raw probabilities', async () => {
    const fixture = buildFixtureData(61);
    const payload = assembleMarketPredictionPayload(fixture);
    const aiRes = buildValidAiResponse(payload);

    let capturedAuthHeader = null;
    const publicData = await getLatestMarketPredictions({
      buildPayload: async () => ({
        payload,
        stockMetadataByTicker: fixture.stockMetadataByTicker,
      }),
      clientOptions: {
        baseUrl: 'http://127.0.0.1:8000',
        apiKey: 'internal-secret',
        httpClient: {
          post: async (url, body, cfg) => {
            assert.equal(url, 'http://127.0.0.1:8000/internal/v1/market-predictions');
            capturedAuthHeader = cfg.headers.Authorization;
            return { data: aiRes };
          },
        },
      },
    });

    assert.equal(capturedAuthHeader, 'Bearer internal-secret');
    assert.equal(publicData.as_of_session, payload.as_of_session);
    assert.equal(publicData.validation_label, 'Experimental model');
    assert.equal(publicData.models.return, 'return-predictor-v1');
    assert.equal(publicData.models.risk, 'risk-predictor-v1');
    assert.equal(publicData.predictions.length, 50);
    assert.equal(publicData.predictions[0].return_rank, 1);
    assert.equal(publicData.predictions[49].return_rank, 50);
    assert.equal(publicData.predictions[0].return_probabilities, undefined);
    assert.equal(publicData.predictions[0].risk_probabilities, undefined);
    assert.equal(publicData.predictions[0].return_rank_score, undefined);

    const envelope = new ApiResponse(200, publicData, 'Market predictions retrieved successfully');
    assert.equal(envelope.success, true);
    assert.equal(envelope.statusCode, 200);
    assert.equal(envelope.data.predictions.length, 50);
  });
});
