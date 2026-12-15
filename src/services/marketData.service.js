import axios from 'axios';
import { Op } from 'sequelize';
import { Stock, MarketData, SpyBar } from '../models/index.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/index.js';
import {
  BENCHMARK_TICKER,
  REQUIRED_PREDICTION_SESSIONS,
  getPredictionUniverse,
} from '../config/predictionUniverse.js';

const ALPACA_DATA_URL = 'https://data.alpaca.markets/v2';
const ALPACA_TIMEOUT_MS = 20000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const AFTER_CLOSE_BUFFER_MINUTES = 20;
const DEFAULT_SYNC_SESSIONS = 65;

const getAlpacaHeaders = () => {
  const apiKey = env.alpaca.apiKeyId;
  const apiSecret = env.alpaca.apiSecretKey;

  if (!apiKey || !apiSecret) {
    throw new ApiError(
      500,
      'Alpaca API credentials missing. Please set APCA_API_KEY_ID and APCA_API_SECRET_KEY in environment variables.'
    );
  }

  return {
    'APCA-API-KEY-ID': apiKey,
    'APCA-API-SECRET-KEY': apiSecret,
    accept: 'application/json',
  };
};

/**
 * Extract NYSE local date (YYYY-MM-DD) and minutes since midnight from an Alpaca clock timestamp
 * (e.g. '2026-12-05T18:33:15.548491299-05:00')
 */
const parseMarketClockLocalParts = (clockTimestamp) => {
  const match = String(clockTimestamp || '').match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
  if (match) {
    return {
      date: match[1],
      minutesOfDay: Number(match[2]) * 60 + Number(match[3]),
    };
  }

  const now = new Date();
  return {
    date: now.toISOString().slice(0, 10),
    minutesOfDay: now.getUTCHours() * 60 + now.getUTCMinutes(),
  };
};

const parseHHMMToMinutes = (hhmm) => {
  const [hours, minutes] = String(hhmm || '16:00').split(':').map(Number);
  return (Number.isFinite(hours) ? hours : 16) * 60 + (Number.isFinite(minutes) ? minutes : 0);
};

/**
 * Query Alpaca /v2/clock and /v2/calendar to get completed XNYS trading sessions
 * (skips weekends, US holidays, and any in-progress or <20m post-close session)
 * @param {number} sessionCount
 * @returns {Promise<{ sessions: string[], latestCompletedSession: string, marketOpen: boolean }>}
 */
export const getCompletedTradingSessions = async (sessionCount = DEFAULT_SYNC_SESSIONS) => {
  const headers = getAlpacaHeaders();
  const requiredCount = Math.max(sessionCount, REQUIRED_PREDICTION_SESSIONS + 1);

  try {
    const clockResponse = await axios.get(`${env.alpaca.baseUrl}/v2/clock`, {
      headers,
      timeout: ALPACA_TIMEOUT_MS,
    });
    const clock = clockResponse.data || {};
    const { date: marketDateNY, minutesOfDay: marketMinutesNY } = parseMarketClockLocalParts(
      clock.timestamp
    );

    // Fetch enough calendar days (~2x trading days + buffer) to cover weekends & holidays
    const lookbackCalendarDays = Math.ceil(requiredCount * 1.8) + 20;
    const endAnchor = new Date(`${marketDateNY}T12:00:00Z`);
    const startDateStr = new Date(endAnchor.getTime() - lookbackCalendarDays * MS_PER_DAY)
      .toISOString()
      .slice(0, 10);

    const calendarResponse = await axios.get(`${env.alpaca.baseUrl}/v2/calendar`, {
      headers,
      params: {
        start: startDateStr,
        end: marketDateNY,
      },
      timeout: ALPACA_TIMEOUT_MS,
    });

    const calendarEntries = Array.isArray(calendarResponse.data) ? calendarResponse.data : [];
    const completedDates = [];

    for (const entry of calendarEntries) {
      if (!entry?.date) continue;

      if (entry.date < marketDateNY) {
        completedDates.push(entry.date);
      } else if (entry.date === marketDateNY) {
        const closeMinutes = parseHHMMToMinutes(entry.close);
        if (!clock.is_open && marketMinutesNY >= closeMinutes + AFTER_CLOSE_BUFFER_MINUTES) {
          completedDates.push(entry.date);
        }
      }
    }

    completedDates.sort();

    if (completedDates.length < requiredCount) {
      throw new ApiError(
        503,
        `Insufficient completed XNYS trading sessions from Alpaca calendar (need ${requiredCount}, found ${completedDates.length})`
      );
    }

    const sessions = completedDates.slice(-requiredCount);

    return {
      sessions,
      latestCompletedSession: sessions[sessions.length - 1],
      marketOpen: Boolean(clock.is_open),
      clockTimestamp: clock.timestamp || new Date().toISOString(),
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err.response) {
      throw new ApiError(
        502,
        `Alpaca Calendar/Clock API error (${err.response.status}): ${JSON.stringify(err.response.data)}`
      );
    }
    throw new ApiError(502, `Failed to communicate with Alpaca Calendar/Clock API: ${err.message}`);
  }
};

/**
 * Sync verified after-close daily bars (feed=sip, adjustment=all) for the approved prediction
 * universe stocks + SPY benchmark, and stamp verified_at only on complete sessions.
 *
 * @param {{ sessions?: number, force?: boolean }} [options]
 */
export const syncVerifiedMarketData = async ({
  sessions = DEFAULT_SYNC_SESSIONS,
  force = false,
} = {}) => {
  const headers = getAlpacaHeaders();

  let universe;
  try {
    universe = getPredictionUniverse();
  } catch (err) {
    throw new ApiError(500, err.message);
  }

  // 1. Load universe stocks from DB so we have stock_id for every expected ticker
  const dbStocks = await Stock.findAll({
    where: {
      ticker: { [Op.in]: universe.tickers },
    },
    attributes: ['id', 'ticker'],
  });

  const stockMap = new Map();
  for (const stock of dbStocks) {
    stockMap.set(stock.ticker.trim().toUpperCase(), stock.id);
  }

  const missingFromStocksTable = universe.tickers.filter((ticker) => !stockMap.has(ticker));
  if (missingFromStocksTable.length > 0) {
    throw new ApiError(
      400,
      `Universe ticker(s) missing from stocks table (${missingFromStocksTable.length}): ${missingFromStocksTable.join(', ')}. Add or seed them first.`
    );
  }

  // 2. Resolve latest completed XNYS sessions (skips weekends, holidays, and intraday bars)
  const sessionsToSync = Math.max(Number(sessions) || DEFAULT_SYNC_SESSIONS, REQUIRED_PREDICTION_SESSIONS + 1);
  const {
    sessions: targetSessions,
    latestCompletedSession,
    marketOpen,
    clockTimestamp,
  } = await getCompletedTradingSessions(sessionsToSync);

  const targetSessionSet = new Set(targetSessions);
  const startDate = targetSessions[0];
  const endDate = latestCompletedSession;

  // Cap `end` at least 20m before Alpaca's current clock so free-tier SIP never rejects
  // a date-only `end` string as "recent SIP data" when queried the same evening after close.
  const clockMs = Date.parse(clockTimestamp);
  const safeSipCutoffMs =
    (Number.isFinite(clockMs) ? clockMs : Date.now()) - AFTER_CLOSE_BUFFER_MINUTES * 60 * 1000;
  const endOfSessionUtcMs = Date.parse(`${endDate}T23:59:59Z`);
  const safeEndParam = new Date(Math.min(endOfSessionUtcMs, safeSipCutoffMs)).toISOString();

  // 3. Skip cleanly if all target sessions are already verified (e.g. weekends or repeat runs)
  if (!force) {
    const stockIds = Array.from(stockMap.values());
    const [verifiedStockRowCount, verifiedSpyRowCount] = await Promise.all([
      MarketData.count({
        where: {
          stock_id: { [Op.in]: stockIds },
          date: { [Op.in]: targetSessions },
          adjusted_close: { [Op.ne]: null },
          verified_at: { [Op.ne]: null },
        },
      }),
      SpyBar.count({
        where: {
          date: { [Op.in]: targetSessions },
          verified_at: { [Op.ne]: null },
        },
      }),
    ]);

    const expectedStockRows = universe.tickers.length * targetSessions.length;
    if (
      verifiedStockRowCount === expectedStockRows &&
      verifiedSpyRowCount === targetSessions.length
    ) {
      return {
        skipped: true,
        universeVersion: universe.version,
        tickerCount: universe.tickers.length,
        latestCompletedSession,
        marketOpen,
        sessionsRequested: targetSessions.length,
        verifiedSessions: targetSessions.length,
        incompleteSessions: [],
        stockBarsUpserted: 0,
        spyBarsUpserted: 0,
        feed: 'sip',
        adjustment: 'all',
        verifiedAt: null,
      };
    }
  }

  // 4. Fetch daily SIP all-adjusted bars for all universe tickers + SPY with pagination
  const allSymbols = [...universe.tickers, BENCHMARK_TICKER].join(',');
  const barsByDate = new Map();
  let nextPageToken = null;

  try {
    do {
      const params = {
        symbols: allSymbols,
        timeframe: '1Day',
        adjustment: 'all',
        feed: 'sip',
        start: `${startDate}T00:00:00Z`,
        end: safeEndParam,
        limit: 10000,
      };
      if (nextPageToken) {
        params.page_token = nextPageToken;
      }

      const response = await axios.get(`${ALPACA_DATA_URL}/stocks/bars`, {
        params,
        headers,
        timeout: ALPACA_TIMEOUT_MS,
      });

      const payload = response.data || {};
      const rawBarsBySymbol = payload.bars || {};
      nextPageToken = payload.next_page_token || null;

      for (const [rawSymbol, symbolBars] of Object.entries(rawBarsBySymbol)) {
        const symbol = rawSymbol.trim().toUpperCase();
        if (!Array.isArray(symbolBars)) continue;

        for (const bar of symbolBars) {
          if (!bar?.t) continue;
          const sessionDate = String(bar.t).split('T')[0];

          // Reject any bar outside our completed NYSE calendar sessions
          if (!targetSessionSet.has(sessionDate)) continue;

          const closeVal = Number(bar.c);
          const volumeVal = Number(bar.v ?? 0);
          if (!Number.isFinite(closeVal) || closeVal <= 0) continue;
          if (!Number.isFinite(volumeVal) || volumeVal < 0) continue;

          if (!barsByDate.has(sessionDate)) {
            barsByDate.set(sessionDate, new Map());
          }
          barsByDate.get(sessionDate).set(symbol, {
            open: Number.isFinite(Number(bar.o)) ? Number(bar.o) : closeVal,
            high: Number.isFinite(Number(bar.h)) ? Number(bar.h) : closeVal,
            low: Number.isFinite(Number(bar.l)) ? Number(bar.l) : closeVal,
            close: closeVal,
            adjusted_close: closeVal,
            volume: Math.trunc(volumeVal),
          });
        }
      }
    } while (nextPageToken !== null);
  } catch (err) {
    if (err.response) {
      throw new ApiError(
        502,
        `Alpaca SIP Bars API error (${err.response.status}): ${JSON.stringify(err.response.data)}`
      );
    }
    throw new ApiError(502, `Failed to communicate with Alpaca SIP Bars API: ${err.message}`);
  }

  // 5. Verify session completeness before stamping verified_at
  const verifiedAt = new Date();
  const stockRecordsToUpsert = [];
  const spyRecordsToUpsert = [];
  const verifiedSessions = [];
  const incompleteSessions = [];

  for (const sessionDate of targetSessions) {
    const symbolMap = barsByDate.get(sessionDate);
    const missingTickers = [];

    if (!symbolMap || !symbolMap.has(BENCHMARK_TICKER)) {
      missingTickers.push(BENCHMARK_TICKER);
    }
    for (const ticker of universe.tickers) {
      if (!symbolMap || !symbolMap.has(ticker)) {
        missingTickers.push(ticker);
      }
    }

    if (missingTickers.length > 0) {
      incompleteSessions.push({
        session_date: sessionDate,
        missing_count: missingTickers.length,
        missing_tickers: missingTickers.slice(0, 10),
      });
      continue;
    }

    verifiedSessions.push(sessionDate);

    const spyBar = symbolMap.get(BENCHMARK_TICKER);
    spyRecordsToUpsert.push({
      date: sessionDate,
      adjusted_close: spyBar.adjusted_close,
      volume: spyBar.volume,
      verified_at: verifiedAt,
    });

    for (const ticker of universe.tickers) {
      const bar = symbolMap.get(ticker);
      stockRecordsToUpsert.push({
        stock_id: stockMap.get(ticker),
        date: sessionDate,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        adjusted_close: bar.adjusted_close,
        volume: bar.volume,
        fetched_at: verifiedAt,
        verified_at: verifiedAt,
      });
    }
  }

  // 6. Bulk upsert verified rows in chunks
  const CHUNK_SIZE = 2000;
  for (let i = 0; i < stockRecordsToUpsert.length; i += CHUNK_SIZE) {
    const chunk = stockRecordsToUpsert.slice(i, i + CHUNK_SIZE);
    await MarketData.bulkCreate(chunk, {
      updateOnDuplicate: [
        'open',
        'high',
        'low',
        'close',
        'adjusted_close',
        'volume',
        'fetched_at',
        'verified_at',
        'updated_at',
      ],
    });
  }

  if (spyRecordsToUpsert.length > 0) {
    await SpyBar.bulkCreate(spyRecordsToUpsert, {
      updateOnDuplicate: ['adjusted_close', 'volume', 'verified_at', 'updated_at'],
    });
  }

  return {
    skipped: false,
    universeVersion: universe.version,
    tickerCount: universe.tickers.length,
    latestCompletedSession,
    marketOpen,
    sessionsRequested: targetSessions.length,
    verifiedSessions: verifiedSessions.length,
    incompleteSessions,
    stockBarsUpserted: stockRecordsToUpsert.length,
    spyBarsUpserted: spyRecordsToUpsert.length,
    feed: 'sip',
    adjustment: 'all',
    verifiedAt: verifiedAt.toISOString(),
  };
};

/**
 * Fetch latest market bars from Alpaca using Axios and upsert into market_data table
 * @returns {Promise<{ success: boolean, totalStocks: number, updatedCount: number, data: Array }>}
 */
export const refreshMarketData = async (filterSymbols = null) => {
  const whereClause = { is_active: true };
  if (filterSymbols && Array.isArray(filterSymbols) && filterSymbols.length > 0) {
    whereClause.ticker = filterSymbols.map((s) => s.toUpperCase());
  }

  // Step 1: Fetch active stocks from stocks table
  const activeStocks = await Stock.findAll({
    where: whereClause,
    attributes: ['id', 'ticker'],
  });

  if (!activeStocks || activeStocks.length === 0) {
    return {
      success: true,
      totalStocks: 0,
      updatedCount: 0,
      message: 'No active stocks found in database',
      data: [],
    };
  }

  // Map ticker -> stock_id
  const stockMap = new Map();
  activeStocks.forEach((stock) => {
    stockMap.set(stock.ticker.toUpperCase(), stock.id);
  });

  // Make comma-separated string like "AAPL,MSFT,TSLA"
  const symbols = activeStocks.map((stock) => stock.ticker.toUpperCase()).join(',');

  // Step 2: Call Alpaca Data endpoint using Axios
  const apiKey = env.alpaca.apiKeyId;
  const apiSecret = env.alpaca.apiSecretKey;

  if (!apiKey || !apiSecret) {
    throw new ApiError(
      500,
      'Alpaca API credentials missing. Please set APCA_API_KEY_ID and APCA_API_SECRET_KEY in environment variables.'
    );
  }

  const url = `${ALPACA_DATA_URL}/stocks/bars/latest`;

  let payload;
  try {
    const response = await axios.get(url, {
      params: { symbols },
      headers: {
        'APCA-API-KEY-ID': apiKey,
        'APCA-API-SECRET-KEY': apiSecret,
        accept: 'application/json',
      },
    });
    payload = response.data;
  } catch (err) {
    if (err.response) {
      throw new ApiError(
        err.response.status,
        `Alpaca Data API error (${err.response.status}): ${JSON.stringify(err.response.data)}`
      );
    }
    throw new ApiError(502, `Failed to communicate with Alpaca Data API: ${err.message}`);
  }

  const bars = payload?.bars || {};

  // Step 3: Loop through JSON response for each symbol
  const recordsToUpsert = [];

  for (const [symbol, bar] of Object.entries(bars)) {
    const stockId = stockMap.get(symbol.toUpperCase());
    if (stockId && bar) {
      const barDate = bar.t ? bar.t.split('T')[0] : new Date().toISOString().split('T')[0];

      recordsToUpsert.push({
        stock_id: stockId,
        date: barDate,
        open: bar.o,
        high: bar.h,
        low: bar.l,
        close: bar.c,
        volume: bar.v || 0,
        fetched_at: new Date(),
      });
    }
  }

  // Step 4: Upsert into market_data table on (stock_id, date) duplicate
  if (recordsToUpsert.length > 0) {
    await MarketData.bulkCreate(recordsToUpsert, {
      updateOnDuplicate: ['open', 'high', 'low', 'close', 'volume', 'fetched_at', 'updated_at'],
    });
  }

  return {
    success: true,
    totalStocks: activeStocks.length,
    updatedCount: recordsToUpsert.length,
    data: recordsToUpsert,
  };
};

export default {
  refreshMarketData,
  getCompletedTradingSessions,
  syncVerifiedMarketData,
};
