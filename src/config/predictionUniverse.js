/**
 * Frozen Prediction Universe Configuration
 *
 * Keeps the approved 50-ticker peer group versioned independently from `stocks.is_active`,
 * matching `reference_universe` in `dataset_metadata.json` and the HalalifyAI
 * `market-prediction-v1` contract.
 */

export const PREDICTION_UNIVERSE_MIN_TICKERS = 45;
export const PREDICTION_UNIVERSE_MAX_TICKERS = 50;
export const REQUIRED_PREDICTION_SESSIONS = 61;
export const BENCHMARK_TICKER = 'SPY';

export const PREDICTION_UNIVERSE = {
  version: 'research-universe-v1',
  effectiveFrom: '2026-01-01',
  tickers: [
    'AAPL', 'MSFT', 'NVDA', 'AMD', 'AVGO', 'ORCL', 'ADBE', 'CRM', 'CSCO', 'INTC',
    'GOOGL', 'META', 'NFLX', 'AMZN', 'TSLA', 'HD', 'LOW', 'NKE', 'SBUX', 'MCD',
    'COST', 'WMT', 'JNJ', 'LLY', 'ABBV', 'MRK', 'TMO', 'ABT', 'DHR', 'CAT',
    'DE', 'HON', 'UPS', 'UNP', 'GE', 'XOM', 'CVX', 'COP', 'SLB', 'JPM',
    'BAC', 'GS', 'MS', 'V', 'MA', 'PG', 'KO', 'PEP', 'LIN', 'NEE',
  ],
};

/**
 * Returns the normalized, deduplicated active prediction universe and validates size bounds.
 * @returns {{ version: string, effectiveFrom: string, tickers: string[] }}
 */
export const getPredictionUniverse = () => {
  const uniqueTickers = Array.from(
    new Set(
      (PREDICTION_UNIVERSE.tickers || [])
        .map((ticker) => String(ticker).trim().toUpperCase())
        .filter(Boolean)
    )
  );

  if (
    uniqueTickers.length < PREDICTION_UNIVERSE_MIN_TICKERS ||
    uniqueTickers.length > PREDICTION_UNIVERSE_MAX_TICKERS
  ) {
    throw new Error(
      `Prediction universe '${PREDICTION_UNIVERSE.version}' must contain between ` +
        `${PREDICTION_UNIVERSE_MIN_TICKERS} and ${PREDICTION_UNIVERSE_MAX_TICKERS} unique tickers ` +
        `(found ${uniqueTickers.length}).`
    );
  }

  return {
    version: PREDICTION_UNIVERSE.version,
    effectiveFrom: PREDICTION_UNIVERSE.effectiveFrom,
    tickers: uniqueTickers,
  };
};

export default {
  PREDICTION_UNIVERSE_MIN_TICKERS,
  PREDICTION_UNIVERSE_MAX_TICKERS,
  REQUIRED_PREDICTION_SESSIONS,
  BENCHMARK_TICKER,
  PREDICTION_UNIVERSE,
  getPredictionUniverse,
};

