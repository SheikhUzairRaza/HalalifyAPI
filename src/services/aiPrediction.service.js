import axios from 'axios';
import { Op, fn, col } from 'sequelize';
import { Stock, MarketData, SpyBar } from '../models/index.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/index.js';
import {
  BENCHMARK_TICKER,
  REQUIRED_PREDICTION_SESSIONS,
  getPredictionUniverse,
} from '../config/predictionUniverse.js';

export const MARKET_PREDICTION_CONTRACT_VERSION = 'market-prediction-v1';
const VALID_RETURN_CLASSES = ['Lower', 'Middle', 'Higher'];
const VALID_RISK_CLASSES = ['Low', 'Medium', 'High'];
const PROBABILITY_SUM_TOLERANCE = 1e-4;

/**
 * Pure helper that validates and assembles the exact `market-prediction-v1` payload
 * from pre-loaded universe, session dates, stock bars, and SPY bars.
 *
 * @param {{
 *   universe: { version: string, tickers: string[] },
 *   sessions: string[],
 *   stockRows: Array<{ ticker: string, date: string, adjusted_close: number|string, volume: number|string, verified_at: Date|string }>,
 *   spyRowsByDate: Map<string, { date: string, adjusted_close: number|string, verified_at: Date|string }>,
 *   priorSpyRow?: { date: string, adjusted_close: number|string } | null,
 * }} params
 */
export const assembleMarketPredictionPayload = ({
  universe,
  sessions,
  stockRows,
  spyRowsByDate,
  priorSpyRow = null,
}) => {
  if (!Array.isArray(sessions) || sessions.length < REQUIRED_PREDICTION_SESSIONS) {
    throw new ApiError(
      503,
      `At least ${REQUIRED_PREDICTION_SESSIONS} consecutive verified sessions are required (found ${sessions?.length || 0}). Run verified market data sync first.`,
      [],
      'PREDICTION_INPUT_UNAVAILABLE'
    );
  }

  const targetSessions = sessions.slice(-REQUIRED_PREDICTION_SESSIONS);
  const asOfSession = targetSessions[targetSessions.length - 1];
  const expectedTickers = universe.tickers;
  const expectedTickerSet = new Set(expectedTickers);
  const targetSessionSet = new Set(targetSessions);

  // 1. Validate stock bars: exact ticker/session coverage, no duplicates, positive closes, nonnegative volumes
  const seenPairs = new Set();
  const bars = [];
  let latestAvailableAtMs = null;

  for (const row of stockRows) {
    const ticker = String(row.ticker || '').trim().toUpperCase();
    const sessionDate = String(row.date || '').trim();

    if (!expectedTickerSet.has(ticker) || !targetSessionSet.has(sessionDate)) {
      continue;
    }

    const pairKey = `${ticker}|${sessionDate}`;
    if (seenPairs.has(pairKey)) {
      throw new ApiError(
        422,
        `Duplicate verified bar detected for ${ticker} on ${sessionDate}.`,
        [],
        'PREDICTION_INPUT_INVALID'
      );
    }
    seenPairs.add(pairKey);

    const adjustedClose = Number(row.adjusted_close);
    const volume = Number(row.volume ?? 0);

    if (!Number.isFinite(adjustedClose) || adjustedClose <= 0) {
      throw new ApiError(
        422,
        `Invalid adjusted_close for ${ticker} on ${sessionDate}.`,
        [],
        'PREDICTION_INPUT_INVALID'
      );
    }

    if (!Number.isFinite(volume) || volume < 0) {
      throw new ApiError(
        422,
        `Invalid volume for ${ticker} on ${sessionDate}.`,
        [],
        'PREDICTION_INPUT_INVALID'
      );
    }

    if (!row.verified_at) {
      throw new ApiError(
        503,
        `Unverified bar detected for ${ticker} on ${sessionDate}.`,
        [],
        'PREDICTION_INPUT_UNAVAILABLE'
      );
    }

    const verifiedAtMs = new Date(row.verified_at).getTime();
    if (!Number.isFinite(verifiedAtMs)) {
      throw new ApiError(
        503,
        `Invalid verified_at timestamp for ${ticker} on ${sessionDate}.`,
        [],
        'PREDICTION_INPUT_UNAVAILABLE'
      );
    }

    if (sessionDate === asOfSession) {
      latestAvailableAtMs =
        latestAvailableAtMs === null ? verifiedAtMs : Math.max(latestAvailableAtMs, verifiedAtMs);
    }

    bars.push({
      ticker,
      session_date: sessionDate,
      adjusted_close: adjustedClose,
      volume: Math.trunc(volume),
    });
  }

  const expectedBarCount = expectedTickers.length * targetSessions.length;
  if (bars.length !== expectedBarCount) {
    throw new ApiError(
      422,
      `Incomplete stock panel for ${asOfSession}: expected ${expectedBarCount} unique bars (${expectedTickers.length} tickers x ${targetSessions.length} sessions), got ${bars.length}.`,
      [],
      'PREDICTION_INPUT_INVALID'
    );
  }

  // Chronological ordering by session_date ascending, then ticker ascending
  // (required by HalalifyAI phase9_panel_validation)
  bars.sort((a, b) => {
    if (a.session_date !== b.session_date) return a.session_date.localeCompare(b.session_date);
    return a.ticker.localeCompare(b.ticker);
  });

  // 2. Build SPY benchmark returns: spy_return[t] = adjusted_close[t] / adjusted_close[t - 1] - 1
  const spyReturns = [];
  let prevSpyClose =
    priorSpyRow && Number.isFinite(Number(priorSpyRow.adjusted_close)) && Number(priorSpyRow.adjusted_close) > 0
      ? Number(priorSpyRow.adjusted_close)
      : null;

  for (let i = 0; i < targetSessions.length; i += 1) {
    const sessionDate = targetSessions[i];
    const spyRow = spyRowsByDate.get(sessionDate);

    if (!spyRow || !spyRow.verified_at) {
      throw new ApiError(
        503,
        `Missing verified ${BENCHMARK_TICKER} benchmark bar for session ${sessionDate}.`,
        [],
        'PREDICTION_INPUT_UNAVAILABLE'
      );
    }

    const spyClose = Number(spyRow.adjusted_close);
    if (!Number.isFinite(spyClose) || spyClose <= 0) {
      throw new ApiError(
        422,
        `Invalid ${BENCHMARK_TICKER} adjusted_close on ${sessionDate}.`,
        [],
        'PREDICTION_INPUT_INVALID'
      );
    }

    const spyVerifiedMs = new Date(spyRow.verified_at).getTime();
    if (!Number.isFinite(spyVerifiedMs)) {
      throw new ApiError(
        503,
        `Invalid ${BENCHMARK_TICKER} verified_at timestamp on ${sessionDate}.`,
        [],
        'PREDICTION_INPUT_UNAVAILABLE'
      );
    }
    if (sessionDate === asOfSession) {
      latestAvailableAtMs =
        latestAvailableAtMs === null ? spyVerifiedMs : Math.max(latestAvailableAtMs, spyVerifiedMs);
    }

    let dailyReturn = null;
    if (prevSpyClose !== null) {
      dailyReturn = spyClose / prevSpyClose - 1;
      if (!Number.isFinite(dailyReturn) || dailyReturn <= -1) {
        throw new ApiError(
          422,
          `Invalid ${BENCHMARK_TICKER} daily return on ${sessionDate}.`,
          [],
          'PREDICTION_INPUT_INVALID'
        );
      }
    } else if (i > 0) {
      throw new ApiError(
        422,
        `Missing prior ${BENCHMARK_TICKER} close required to compute return on ${sessionDate}.`,
        [],
        'PREDICTION_INPUT_INVALID'
      );
    }

    spyReturns.push({
      session_date: sessionDate,
      return: dailyReturn,
    });

    prevSpyClose = spyClose;
  }

  if (latestAvailableAtMs === null) {
    throw new ApiError(
      503,
      `After-close verification timestamp could not be determined for ${asOfSession}.`,
      [],
      'PREDICTION_INPUT_UNAVAILABLE'
    );
  }

  return {
    contract_version: MARKET_PREDICTION_CONTRACT_VERSION,
    as_of_session: asOfSession,
    universe: {
      version: universe.version,
      tickers: [...expectedTickers],
    },
    bars,
    benchmark: {
      ticker: BENCHMARK_TICKER,
      returns: spyReturns,
    },
    provenance: {
      provider: 'alpaca',
      feed: 'sip',
      adjustment: 'all',
      price_basis: 'all_adjusted_close',
      dataset_version: `alpaca-sip-adjusted-${asOfSession}-v1`,
      available_at: new Date(latestAvailableAtMs).toISOString(),
    },
  };
};

/**
 * Load verified 61-session panel for the approved prediction universe + SPY from MySQL
 * and assemble the exact `market-prediction-v1` internal AI request payload.
 *
 * @returns {Promise<{
 *   payload: object,
 *   stockMetadataByTicker: Map<string, { id: string, ticker: string, name: string, sector: string|null, exchange: string|null }>
 * }>}
 */
export const buildMarketPredictionPayload = async () => {
  let universe;
  try {
    universe = getPredictionUniverse();
  } catch (err) {
    throw new ApiError(503, err.message, [], 'PREDICTION_INPUT_UNAVAILABLE');
  }

  // 1. Verify all expected universe tickers exist in `stocks` table
  const dbStocks = await Stock.findAll({
    where: { ticker: { [Op.in]: universe.tickers } },
    attributes: ['id', 'ticker', 'name', 'sector', 'exchange'],
    raw: true,
  });

  const stockIdToTicker = new Map();
  const stockMetadataByTicker = new Map();
  for (const stock of dbStocks) {
    const ticker = String(stock.ticker).trim().toUpperCase();
    stockIdToTicker.set(stock.id, ticker);
    stockMetadataByTicker.set(ticker, {
      id: stock.id,
      ticker,
      name: stock.name,
      sector: stock.sector || null,
      exchange: stock.exchange || null,
    });
  }

  const missingTickers = universe.tickers.filter((ticker) => !stockMetadataByTicker.has(ticker));
  if (missingTickers.length > 0) {
    throw new ApiError(
      503,
      `Approved universe ticker(s) missing from stocks table (${missingTickers.length}): ${missingTickers.slice(0, 10).join(', ')}`,
      [],
      'PREDICTION_INPUT_UNAVAILABLE'
    );
  }

  const stockIds = Array.from(stockIdToTicker.keys());

  // 2. Load recent verified SPY sessions (serves as the verified XNYS session timeline)
  const spyBarsDesc = await SpyBar.findAll({
    where: { verified_at: { [Op.ne]: null } },
    attributes: ['date', 'adjusted_close', 'verified_at'],
    order: [['date', 'DESC']],
    limit: REQUIRED_PREDICTION_SESSIONS + 60,
    raw: true,
  });

  if (spyBarsDesc.length < REQUIRED_PREDICTION_SESSIONS) {
    throw new ApiError(
      503,
      `Insufficient verified ${BENCHMARK_TICKER} benchmark history (need ${REQUIRED_PREDICTION_SESSIONS}, found ${spyBarsDesc.length}). Run verified market data sync first.`,
      [],
      'PREDICTION_INPUT_UNAVAILABLE'
    );
  }

  const spyBarsAsc = [...spyBarsDesc].reverse();
  const spyRowsByDate = new Map();
  const spyDatesAsc = [];
  for (const row of spyBarsAsc) {
    spyRowsByDate.set(row.date, row);
    spyDatesAsc.push(row.date);
  }

  // 3. Find dates where ALL universe stocks have verified adjusted_close rows
  const sessionCounts = await MarketData.findAll({
    where: {
      stock_id: { [Op.in]: stockIds },
      date: { [Op.in]: spyDatesAsc },
      adjusted_close: { [Op.ne]: null },
      verified_at: { [Op.ne]: null },
    },
    attributes: ['date', [fn('COUNT', fn('DISTINCT', col('stock_id'))), 'stock_count']],
    group: ['date'],
    raw: true,
  });

  const completeDateSet = new Set();
  for (const entry of sessionCounts) {
    if (Number(entry.stock_count) === universe.tickers.length) {
      completeDateSet.add(entry.date);
    }
  }

  // 4. Find the latest block of 61 consecutive verified XNYS sessions (no skipped gaps)
  let endIdx = -1;
  for (let i = spyDatesAsc.length - 1; i >= REQUIRED_PREDICTION_SESSIONS - 1; i -= 1) {
    let isConsecutiveBlock = true;
    for (let j = i - REQUIRED_PREDICTION_SESSIONS + 1; j <= i; j += 1) {
      if (!completeDateSet.has(spyDatesAsc[j])) {
        isConsecutiveBlock = false;
        break;
      }
    }
    if (isConsecutiveBlock) {
      endIdx = i;
      break;
    }
  }

  if (endIdx === -1) {
    throw new ApiError(
      503,
      `Cannot find ${REQUIRED_PREDICTION_SESSIONS} consecutive verified sessions with complete coverage for all ${universe.tickers.length} universe tickers and ${BENCHMARK_TICKER}.`,
      [],
      'PREDICTION_INPUT_UNAVAILABLE'
    );
  }

  const startIdx = endIdx - REQUIRED_PREDICTION_SESSIONS + 1;
  const targetSessions = spyDatesAsc.slice(startIdx, endIdx + 1);
  const priorSpyRow = startIdx > 0 ? spyBarsAsc[startIdx - 1] : null;

  // 5. Fetch the exact 61 x N verified stock bars
  const rawMarketRows = await MarketData.findAll({
    where: {
      stock_id: { [Op.in]: stockIds },
      date: { [Op.in]: targetSessions },
      adjusted_close: { [Op.ne]: null },
      verified_at: { [Op.ne]: null },
    },
    attributes: ['stock_id', 'date', 'adjusted_close', 'volume', 'verified_at'],
    raw: true,
  });

  const stockRows = rawMarketRows.map((row) => ({
    ticker: stockIdToTicker.get(row.stock_id),
    date: row.date,
    adjusted_close: row.adjusted_close,
    volume: row.volume,
    verified_at: row.verified_at,
  }));

  const payload = assembleMarketPredictionPayload({
    universe,
    sessions: targetSessions,
    stockRows,
    spyRowsByDate,
    priorSpyRow,
  });

  return {
    payload,
    stockMetadataByTicker,
  };
};

/**
 * Validate a probability map (all expected keys finite in [0, 1] and summing to 1)
 */
const validateProbabilityGroup = (probs, expectedKeys, label, ticker) => {
  if (!probs || typeof probs !== 'object' || Array.isArray(probs)) {
    throw new ApiError(
      502,
      `AI response missing valid ${label} probabilities for ${ticker}.`,
      [],
      'AI_RESPONSE_INVALID'
    );
  }

  let sum = 0;
  for (const key of expectedKeys) {
    const val = probs[key];
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0 || val > 1) {
      throw new ApiError(
        502,
        `AI response contains invalid ${label} probability '${key}' for ${ticker}.`,
        [],
        'AI_RESPONSE_INVALID'
      );
    }
    sum += val;
  }

  if (Math.abs(sum - 1) > PROBABILITY_SUM_TOLERANCE) {
    throw new ApiError(
      502,
      `AI response ${label} probabilities do not sum to 1 for ${ticker} (sum=${sum}).`,
      [],
      'AI_RESPONSE_INVALID'
    );
  }
};

/**
 * Strictly validate the AI-to-Node response contract before exposing or persisting predictions.
 * Never repairs, drops, or fabricates partial rankings.
 *
 * @param {object} responseData
 * @param {object} requestPayload
 * @returns {object}
 */
export const validateAiPredictionResponse = (responseData, requestPayload) => {
  if (!responseData || typeof responseData !== 'object' || Array.isArray(responseData)) {
    throw new ApiError(502, 'AI service returned a malformed response payload.', [], 'AI_RESPONSE_INVALID');
  }

  if (responseData.contract_version !== requestPayload.contract_version) {
    throw new ApiError(
      502,
      `AI contract version mismatch: expected '${requestPayload.contract_version}', received '${responseData.contract_version}'.`,
      [],
      'AI_CONTRACT_MISMATCH'
    );
  }

  if (responseData.as_of_session !== requestPayload.as_of_session) {
    throw new ApiError(
      502,
      `AI response as_of_session mismatch: expected '${requestPayload.as_of_session}', received '${responseData.as_of_session}'.`,
      [],
      'AI_RESPONSE_INVALID'
    );
  }

  if (responseData.universe?.version !== requestPayload.universe.version) {
    throw new ApiError(
      502,
      `AI response universe version mismatch: expected '${requestPayload.universe.version}', received '${responseData.universe?.version}'.`,
      [],
      'AI_RESPONSE_INVALID'
    );
  }

  const predictions = responseData.predictions;
  const expectedTickers = requestPayload.universe.tickers;
  const expectedCount = expectedTickers.length;

  if (!Array.isArray(predictions) || predictions.length !== expectedCount) {
    throw new ApiError(
      502,
      `AI response predictions count mismatch: expected ${expectedCount}, received ${Array.isArray(predictions) ? predictions.length : 'non-array'}.`,
      [],
      'AI_RESPONSE_INVALID'
    );
  }

  if (responseData.universe?.peer_count !== expectedCount) {
    throw new ApiError(
      502,
      `AI response peer_count (${responseData.universe?.peer_count}) does not match predictions count (${expectedCount}).`,
      [],
      'AI_RESPONSE_INVALID'
    );
  }

  if (!responseData.models?.return || !responseData.models?.risk) {
    throw new ApiError(
      502,
      'AI response is missing model identifiers (models.return / models.risk).',
      [],
      'AI_RESPONSE_INVALID'
    );
  }

  const expectedTickerSet = new Set(expectedTickers);
  const seenTickers = new Set();
  const seenRanks = new Set();

  for (const item of predictions) {
    if (!item || typeof item !== 'object') {
      throw new ApiError(502, 'AI response contains an invalid prediction entry.', [], 'AI_RESPONSE_INVALID');
    }

    const ticker = String(item.ticker || '').trim().toUpperCase();
    if (!expectedTickerSet.has(ticker)) {
      throw new ApiError(
        502,
        `AI response returned unexpected ticker '${ticker}'.`,
        [],
        'AI_RESPONSE_INVALID'
      );
    }
    if (seenTickers.has(ticker)) {
      throw new ApiError(
        502,
        `AI response returned duplicate ticker '${ticker}'.`,
        [],
        'AI_RESPONSE_INVALID'
      );
    }
    seenTickers.add(ticker);

    if (!VALID_RETURN_CLASSES.includes(item.return_class)) {
      throw new ApiError(
        502,
        `AI response returned invalid return_class '${item.return_class}' for ${ticker}.`,
        [],
        'AI_RESPONSE_INVALID'
      );
    }

    if (!VALID_RISK_CLASSES.includes(item.risk_class)) {
      throw new ApiError(
        502,
        `AI response returned invalid risk_class '${item.risk_class}' for ${ticker}.`,
        [],
        'AI_RESPONSE_INVALID'
      );
    }

    if (typeof item.return_rank_score !== 'number' || !Number.isFinite(item.return_rank_score)) {
      throw new ApiError(
        502,
        `AI response returned non-finite return_rank_score for ${ticker}.`,
        [],
        'AI_RESPONSE_INVALID'
      );
    }

    if (
      !Number.isInteger(item.return_rank) ||
      item.return_rank < 1 ||
      item.return_rank > expectedCount ||
      seenRanks.has(item.return_rank)
    ) {
      throw new ApiError(
        502,
        `AI response returned invalid or duplicate return_rank '${item.return_rank}' for ${ticker}.`,
        [],
        'AI_RESPONSE_INVALID'
      );
    }
    seenRanks.add(item.return_rank);

    validateProbabilityGroup(item.return_probabilities, VALID_RETURN_CLASSES, 'return', ticker);
    validateProbabilityGroup(item.risk_probabilities, VALID_RISK_CLASSES, 'risk', ticker);
  }

  if (seenTickers.size !== expectedCount || seenRanks.size !== expectedCount) {
    throw new ApiError(
      502,
      'AI response did not cover all requested tickers and unique ranks 1..peer_count.',
      [],
      'AI_RESPONSE_INVALID'
    );
  }

  return responseData;
};

/**
 * Send `market-prediction-v1` request to HalalifyAI with bounded timeout & internal auth,
 * validate the response strictly, and map failures to stable backend error codes.
 *
 * @param {object} requestPayload
 * @param {{ httpClient?: typeof axios, baseUrl?: string, timeoutMs?: number, apiKey?: string, apiKeyHeader?: string }} [options]
 * @returns {Promise<object>}
 */
export const requestMarketPredictions = async (requestPayload, options = {}) => {
  const httpClient = options.httpClient || axios;
  const baseUrl = (options.baseUrl || env.ai.baseUrl || '').replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs || env.ai.timeoutMs || 15000;
  const apiKey = options.apiKey !== undefined ? options.apiKey : env.ai.apiKey;
  const apiKeyHeader = (options.apiKeyHeader || env.ai.apiKeyHeader || 'Authorization').trim();

  if (!baseUrl) {
    throw new ApiError(
      503,
      'AI prediction service URL is not configured.',
      [],
      'AI_SERVICE_UNAVAILABLE'
    );
  }

  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  if (apiKey) {
    if (apiKeyHeader.toLowerCase() === 'authorization' && !apiKey.toLowerCase().startsWith('bearer ')) {
      headers[apiKeyHeader] = `Bearer ${apiKey}`;
    } else {
      headers[apiKeyHeader] = apiKey;
    }
  }

  const url = `${baseUrl}/internal/v1/market-predictions`;
  const startedAt = Date.now();

  try {
    const response = await httpClient.post(url, requestPayload, {
      headers,
      timeout: timeoutMs,
    });

    const validated = validateAiPredictionResponse(response.data, requestPayload);
    const latencyMs = Date.now() - startedAt;

    // Never log full 3,050-row request bodies; log metadata only
    console.log(
      `[AI PREDICTION] ok request_id=${validated.request_id || 'n/a'} contract=${validated.contract_version} as_of=${validated.as_of_session} universe=${validated.universe.version} peers=${validated.universe.peer_count} latency_ms=${latencyMs}`
    );

    return validated;
  } catch (err) {
    const latencyMs = Date.now() - startedAt;

    if (err instanceof ApiError) {
      console.error(
        `[AI PREDICTION] failed code=${err.code || 'API_ERROR'} contract=${requestPayload.contract_version} as_of=${requestPayload.as_of_session} universe=${requestPayload.universe?.version} peers=${requestPayload.universe?.tickers?.length || 0} latency_ms=${latencyMs}`
      );
      throw err;
    }

    const status = err.response?.status;
    const errBody = err.response?.data;
    const headerCode = err.response?.headers?.['x-ai-error-code'];
    const remoteCode = String(
      headerCode || errBody?.error?.code || errBody?.code || errBody?.error_code || ''
    ).toUpperCase();
    const remoteDetail =
      typeof errBody?.error?.message === 'string'
        ? errBody.error.message
        : typeof errBody?.detail === 'string'
          ? errBody.detail
          : typeof errBody?.message === 'string'
            ? errBody.message
            : '';

    let mappedError;

    if (
      remoteCode.includes('CONTRACT') ||
      remoteDetail.toLowerCase().includes('contract_version')
    ) {
      mappedError = new ApiError(
        502,
        'AI service rejected the request due to an unsupported contract version.',
        [],
        'AI_CONTRACT_MISMATCH'
      );
    } else if (status === 422 || remoteCode === 'PREDICTION_INPUT_INVALID') {
      mappedError = new ApiError(
        422,
        remoteDetail || 'AI service rejected the market prediction input payload.',
        [],
        'PREDICTION_INPUT_INVALID'
      );
    } else if (remoteCode === 'INPUT_UNAVAILABLE') {
      mappedError = new ApiError(
        503,
        remoteDetail || 'Verified serving-data basis is currently unavailable.',
        [],
        'PREDICTION_INPUT_UNAVAILABLE'
      );
    } else if (
      remoteCode === 'MODEL_UNAVAILABLE' ||
      (status === 503 && (remoteCode.includes('MODEL') || remoteDetail.toLowerCase().includes('model')))
    ) {
      mappedError = new ApiError(
        503,
        'Prediction model artifacts are currently unavailable.',
        [],
        'MODEL_UNAVAILABLE'
      );
    } else {
      mappedError = new ApiError(
        503,
        'AI prediction service is currently unavailable.',
        [],
        'AI_SERVICE_UNAVAILABLE'
      );
    }

    console.error(
      `[AI PREDICTION] failed code=${mappedError.code} upstream_status=${status || 'network'} upstream_code=${remoteCode || 'none'} contract=${requestPayload.contract_version} as_of=${requestPayload.as_of_session} universe=${requestPayload.universe?.version} peers=${requestPayload.universe?.tickers?.length || 0} latency_ms=${latencyMs}`
    );

    throw mappedError;
  }
};

/**
 * Map internal AI `model_validation_status` enum to clear product wording
 * (never exposes raw enum as financial confidence).
 */
const mapValidationStatusToLabel = (status) => {
  if (status === 'development') {
    return 'Experimental model';
  }
  if (status === 'validated' || status === 'production') {
    return 'Validated model';
  }
  return 'Experimental model';
};

/**
 * Map validated AI response + backend stock metadata into the public frontend contract.
 * Preserves AI classes and ranks without recalculating, and keeps uncalibrated probabilities internal.
 *
 * @param {object} aiResponse
 * @param {Map<string, { id: string, ticker: string, name: string, sector?: string|null }>} stockMetadataByTicker
 * @returns {object}
 */
export const formatPublicPredictionResponse = (aiResponse, stockMetadataByTicker) => {
  const mappedPredictions = aiResponse.predictions
    .map((item) => {
      const ticker = String(item.ticker).trim().toUpperCase();
      const stockMeta = stockMetadataByTicker.get(ticker);

      if (!stockMeta) {
        throw new ApiError(
          502,
          `Backend stock metadata missing for predicted ticker '${ticker}'.`,
          [],
          'AI_RESPONSE_INVALID'
        );
      }

      return {
        stock_id: stockMeta.id,
        ticker,
        name: stockMeta.name,
        ...(stockMeta.sector !== undefined && { sector: stockMeta.sector }),
        return_class: item.return_class,
        return_rank: item.return_rank,
        risk_class: item.risk_class,
      };
    })
    .sort((a, b) => a.return_rank - b.return_rank);

  return {
    as_of_session: aiResponse.as_of_session,
    data_cutoff: aiResponse.data_cutoff || 'after_close',
    horizon_trading_sessions: aiResponse.horizon_trading_sessions ?? 20,
    validation_label: mapValidationStatusToLabel(aiResponse.model_validation_status),
    models: {
      return: aiResponse.models.return,
      risk: aiResponse.models.risk,
    },
    predictions: mappedPredictions,
  };
};

/**
 * End-to-end orchestration for GET /api/v1/predictions/latest:
 * 1. Build & validate 61-session verified panel + SPY returns from MySQL
 * 2. Call HalalifyAI internal endpoint with bounded timeout & auth
 * 3. Strictly validate AI response and map to public stock metadata shape
 *
 * @param {object} [options] - Optional dependency overrides for testing
 */
export const getLatestMarketPredictions = async (options = {}) => {
  const buildPayloadFn = options.buildPayload || buildMarketPredictionPayload;
  const requestPredictionsFn = options.requestPredictions || requestMarketPredictions;

  const { payload, stockMetadataByTicker } = await buildPayloadFn();
  const aiResponse = await requestPredictionsFn(payload, options.clientOptions);

  return formatPublicPredictionResponse(aiResponse, stockMetadataByTicker);
};

export default {
  MARKET_PREDICTION_CONTRACT_VERSION,
  assembleMarketPredictionPayload,
  buildMarketPredictionPayload,
  validateAiPredictionResponse,
  requestMarketPredictions,
  formatPublicPredictionResponse,
  getLatestMarketPredictions,
};
