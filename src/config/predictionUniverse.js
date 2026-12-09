/**
 * Frozen Prediction Universe Configuration
 *
 * Keeps the approved 45-50 ticker peer group versioned independently from `stocks.is_active`,
 * matching the HalalifyAI `market-prediction-v1` contract.
 *
 * TODO: Replace the `tickers` array below with the exact 45-50 frozen symbols from the AI team
 * once `research-universe-v1` is handed over.
 */

export const PREDICTION_UNIVERSE_MIN_TICKERS = 45;
export const PREDICTION_UNIVERSE_MAX_TICKERS = 50;
export const REQUIRED_PREDICTION_SESSIONS = 61;
export const BENCHMARK_TICKER = 'SPY';

export const PREDICTION_UNIVERSE = {
  version: 'research-universe-v1',
  effectiveFrom: '2026-01-01',
  tickers: [
    // Tech (16)
    'AAPL', 'MSFT', 'GOOGL', 'NVDA', 'ADBE', 'AMD',
    'AMZN', 'META', 'TSLA', 'AVGO', 'ORCL', 'CRM', 'CSCO', 'INTC', 'QCOM', 'TXN',
    // Healthcare (6)
    'JNJ', 'PFE', 'MRK', 'UNH', 'LLY', 'ABBV',
    // Consumer (9)
    'PG', 'KO', 'PEP', 'WMT', 'COST', 'NKE', 'HD', 'MCD', 'DIS',
    // Energy / Industrial (3)
    'XOM', 'CVX', 'CAT',
    // Financials (4)
    'JPM', 'BAC', 'GS', 'WFC',
    // Alcohol / Tobacco (4)
    'BUD', 'STZ', 'MO', 'PM',
    // Gambling (3)
    'MGM', 'LVS', 'DKNG',
    // Defense (2)
    'LMT', 'RTX',
    // Telecom / Travel (3)
    'T', 'VZ', 'CCL',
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

