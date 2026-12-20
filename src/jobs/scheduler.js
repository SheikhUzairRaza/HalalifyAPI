import cron from 'node-cron';
import { env } from '../config/env.js';
import { refreshMarketData, syncVerifiedMarketData } from '../services/marketData.service.js';
import { refreshFundamentals } from '../services/fundamentals.service.js';
import { runComplianceCheck } from '../services/compliance.service.js';

const createInitialJobState = (name, schedule, timezone) => ({
  name,
  schedule,
  timezone,
  running: false,
  runCount: 0,
  lastRunAt: null,
  lastSuccessAt: null,
  lastDurationMs: null,
  lastResult: null,
  lastError: null,
});

const jobStates = {
  stocksUpdate: createInitialJobState(
    'stocksUpdate',
    env.cron.stocksSchedule,
    env.cron.timezone
  ),
  featuresUpdate: createInitialJobState(
    'featuresUpdate',
    env.cron.featuresSchedule,
    env.cron.timezone
  ),
};

let scheduledTasks = [];

/**
 * Cron Job 1: Daily Stock Prices & Verified Market Data Update (Alpaca)
 * Runs verified after-close SIP bar sync (for AI universe + SPY) and latest bar refresh for all active stocks.
 */
export const runStocksUpdateJob = async (deps = {}) => {
  const state = jobStates.stocksUpdate;
  if (state.running) {
    console.warn('[CRON][stocksUpdate] Skipping run because previous run is still in progress.');
    return { skipped: true, reason: 'already_running' };
  }

  const syncVerifiedFn = deps.syncVerifiedMarketData || syncVerifiedMarketData;
  const refreshMarketFn = deps.refreshMarketData || refreshMarketData;

  state.running = true;
  state.lastRunAt = new Date().toISOString();
  const startedAt = Date.now();
  console.log(`[CRON][stocksUpdate] Started at ${state.lastRunAt}`);

  const summary = {
    verifiedSync: null,
    marketRefresh: null,
    errors: [],
  };

  try {
    try {
      const verifiedRes = await syncVerifiedFn();
      summary.verifiedSync = {
        skipped: Boolean(verifiedRes?.skipped),
        latestCompletedSession: verifiedRes?.latestCompletedSession || null,
        stockBarsUpserted: verifiedRes?.stockBarsUpserted ?? 0,
        spyBarsUpserted: verifiedRes?.spyBarsUpserted ?? 0,
      };
    } catch (err) {
      summary.errors.push(`syncVerifiedMarketData: ${err.message}`);
      console.error('[CRON][stocksUpdate] syncVerifiedMarketData failed:', err.message);
    }

    try {
      const refreshRes = await refreshMarketFn();
      summary.marketRefresh = {
        updatedCount: refreshRes?.updatedCount ?? 0,
        totalStocks: refreshRes?.totalStocks ?? 0,
      };
    } catch (err) {
      summary.errors.push(`refreshMarketData: ${err.message}`);
      console.error('[CRON][stocksUpdate] refreshMarketData failed:', err.message);
    }

    state.runCount += 1;
    state.lastDurationMs = Date.now() - startedAt;
    state.lastResult = summary;

    if (summary.errors.length === 0) {
      state.lastSuccessAt = new Date().toISOString();
      state.lastError = null;
      console.log(
        `[CRON][stocksUpdate] Completed in ${state.lastDurationMs}ms | verified=${summary.verifiedSync?.latestCompletedSession || 'n/a'} | refreshed=${summary.marketRefresh?.updatedCount}/${summary.marketRefresh?.totalStocks}`
      );
    } else {
      state.lastError = summary.errors.join(' | ');
      console.warn(
        `[CRON][stocksUpdate] Finished with warnings in ${state.lastDurationMs}ms: ${state.lastError}`
      );
    }

    return summary;
  } finally {
    state.running = false;
  }
};

/**
 * Cron Job 2: Finnhub Features / Fundamentals Update (+ Shariah Compliance Re-evaluation)
 * Refreshes P/E, market cap, debt ratio, and debt-to-assets from Finnhub for all active stocks,
 * then runs Shariah compliance checks so verdicts stay aligned with the latest financial data.
 */
export const runFeaturesUpdateJob = async (deps = {}) => {
  const state = jobStates.featuresUpdate;
  if (state.running) {
    console.warn('[CRON][featuresUpdate] Skipping run because previous run is still in progress.');
    return { skipped: true, reason: 'already_running' };
  }

  const refreshFundamentalsFn = deps.refreshFundamentals || refreshFundamentals;
  const runComplianceFn = deps.runComplianceCheck || runComplianceCheck;
  const shouldRunCompliance =
    deps.runComplianceAfterFeatures !== undefined
      ? Boolean(deps.runComplianceAfterFeatures)
      : env.cron.runComplianceAfterFeatures;

  state.running = true;
  state.lastRunAt = new Date().toISOString();
  const startedAt = Date.now();
  console.log(`[CRON][featuresUpdate] Started at ${state.lastRunAt}`);

  const summary = {
    fundamentals: null,
    compliance: null,
    errors: [],
  };

  try {
    let upsertedCount = 0;

    try {
      const fundRes = await refreshFundamentalsFn();
      upsertedCount = fundRes?.upsertedCount ?? fundRes?.updatedCount ?? 0;
      summary.fundamentals = {
        upsertedCount,
        totalStocks: fundRes?.totalStocks ?? 0,
      };
    } catch (err) {
      summary.errors.push(`refreshFundamentals: ${err.message}`);
      console.error('[CRON][featuresUpdate] refreshFundamentals failed:', err.message);
    }

    if (shouldRunCompliance && upsertedCount > 0) {
      try {
        const compRes = await runComplianceFn();
        summary.compliance = {
          evaluated: compRes?.evaluated ?? 0,
          compliant: compRes?.compliant ?? 0,
          non_compliant: compRes?.non_compliant ?? 0,
          insufficient_data: compRes?.insufficient_data ?? 0,
        };
      } catch (err) {
        summary.errors.push(`runComplianceCheck: ${err.message}`);
        console.error('[CRON][featuresUpdate] runComplianceCheck failed:', err.message);
      }
    }

    state.runCount += 1;
    state.lastDurationMs = Date.now() - startedAt;
    state.lastResult = summary;

    if (summary.errors.length === 0) {
      state.lastSuccessAt = new Date().toISOString();
      state.lastError = null;
      console.log(
        `[CRON][featuresUpdate] Completed in ${state.lastDurationMs}ms | features=${summary.fundamentals?.upsertedCount}/${summary.fundamentals?.totalStocks}${
          summary.compliance ? ` | compliance=${summary.compliance.evaluated} evaluated` : ''
        }`
      );
    } else {
      state.lastError = summary.errors.join(' | ');
      console.warn(
        `[CRON][featuresUpdate] Finished with warnings in ${state.lastDurationMs}ms: ${state.lastError}`
      );
    }

    return summary;
  } finally {
    state.running = false;
  }
};

/**
 * Start both server-side cron jobs using node-cron.
 */
export const startCronJobs = (options = {}) => {
  const enabled = options.enabled !== undefined ? Boolean(options.enabled) : env.cron.enabled;
  const timezone = options.timezone || env.cron.timezone;
  const stocksSchedule = options.stocksSchedule || env.cron.stocksSchedule;
  const featuresSchedule = options.featuresSchedule || env.cron.featuresSchedule;

  // Prevent duplicate registration if called more than once
  stopCronJobs();

  jobStates.stocksUpdate.schedule = stocksSchedule;
  jobStates.stocksUpdate.timezone = timezone;
  jobStates.featuresUpdate.schedule = featuresSchedule;
  jobStates.featuresUpdate.timezone = timezone;

  if (!enabled) {
    console.log('[CRON] Server-side cron jobs are disabled (ENABLE_CRON_JOBS=false or test env).');
    return [];
  }

  if (!cron.validate(stocksSchedule)) {
    throw new Error(`Invalid CRON_STOCKS_SCHEDULE expression: "${stocksSchedule}"`);
  }
  if (!cron.validate(featuresSchedule)) {
    throw new Error(`Invalid CRON_FEATURES_SCHEDULE expression: "${featuresSchedule}"`);
  }

  const stocksTask = cron.schedule(
    stocksSchedule,
    () => {
      runStocksUpdateJob().catch((err) =>
        console.error('[CRON][stocksUpdate] Unhandled error:', err.message)
      );
    },
    { timezone }
  );

  const featuresTask = cron.schedule(
    featuresSchedule,
    () => {
      runFeaturesUpdateJob().catch((err) =>
        console.error('[CRON][featuresUpdate] Unhandled error:', err.message)
      );
    },
    { timezone }
  );

  scheduledTasks = [stocksTask, featuresTask];

  console.log(
    `[CRON] Scheduled 2 server-side jobs (${timezone}): stocksUpdate="${stocksSchedule}", featuresUpdate="${featuresSchedule}"`
  );

  return scheduledTasks;
};

/**
 * Stop all scheduled cron tasks cleanly (used on shutdown and in tests).
 */
export const stopCronJobs = () => {
  for (const task of scheduledTasks) {
    if (task && typeof task.stop === 'function') {
      task.stop();
    }
    if (task && typeof task.destroy === 'function') {
      task.destroy();
    }
  }
  scheduledTasks = [];
};

/**
 * Return current status and run history of both server-side cron jobs.
 */
export const getCronJobsStatus = () => ({
  enabled: env.cron.enabled,
  activeTasks: scheduledTasks.length,
  timezone: env.cron.timezone,
  runComplianceAfterFeatures: env.cron.runComplianceAfterFeatures,
  jobs: {
    stocksUpdate: { ...jobStates.stocksUpdate },
    featuresUpdate: { ...jobStates.featuresUpdate },
  },
});

export default {
  startCronJobs,
  stopCronJobs,
  getCronJobsStatus,
  runStocksUpdateJob,
  runFeaturesUpdateJob,
};
