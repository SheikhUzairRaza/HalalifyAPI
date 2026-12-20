import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  startCronJobs,
  stopCronJobs,
  getCronJobsStatus,
  runStocksUpdateJob,
  runFeaturesUpdateJob,
} from '../src/jobs/scheduler.js';

describe('Server-Side Cron Jobs (Stocks Update & Finnhub Features Update)', () => {
  afterEach(() => {
    stopCronJobs();
  });

  it('registers both cron jobs when enabled and stops them cleanly', () => {
    const tasks = startCronJobs({
      enabled: true,
      timezone: 'America/New_York',
      stocksSchedule: '45 16 * * 1-5',
      featuresSchedule: '15 17 * * 1-5',
    });

    assert.equal(tasks.length, 2);
    const status = getCronJobsStatus();
    assert.equal(status.activeTasks, 2);
    assert.equal(status.jobs.stocksUpdate.schedule, '45 16 * * 1-5');
    assert.equal(status.jobs.featuresUpdate.schedule, '15 17 * * 1-5');

    stopCronJobs();
    assert.equal(getCronJobsStatus().activeTasks, 0);
  });

  it('does not schedule tasks when enabled is false', () => {
    const tasks = startCronJobs({ enabled: false });
    assert.equal(tasks.length, 0);
    assert.equal(getCronJobsStatus().activeTasks, 0);
  });

  it('rejects invalid cron expressions', () => {
    assert.throws(
      () =>
        startCronJobs({
          enabled: true,
          stocksSchedule: 'not-a-cron',
        }),
      /Invalid CRON_STOCKS_SCHEDULE/
    );
  });

  it('runs stocksUpdate job (verified sync + market refresh) and prevents overlapping runs', async () => {
    let releaseFirst;
    const gate = new Promise((resolve) => {
      releaseFirst = resolve;
    });

    const firstRunPromise = runStocksUpdateJob({
      syncVerifiedMarketData: async () => {
        await gate;
        return {
          skipped: false,
          latestCompletedSession: '2026-12-18',
          stockBarsUpserted: 50,
          spyBarsUpserted: 1,
        };
      },
      refreshMarketData: async () => ({
        updatedCount: 64,
        totalStocks: 64,
      }),
    });

    // Trigger a concurrent second run while first is in progress
    const overlapResult = await runStocksUpdateJob({
      syncVerifiedMarketData: async () => {
        throw new Error('Should not run while locked');
      },
    });
    assert.equal(overlapResult.skipped, true);
    assert.equal(overlapResult.reason, 'already_running');

    releaseFirst();
    const result = await firstRunPromise;

    assert.equal(result.errors.length, 0);
    assert.equal(result.verifiedSync.latestCompletedSession, '2026-12-18');
    assert.equal(result.marketRefresh.updatedCount, 64);

    const status = getCronJobsStatus();
    assert.equal(status.jobs.stocksUpdate.running, false);
    assert.equal(status.jobs.stocksUpdate.lastError, null);
    assert.ok(status.jobs.stocksUpdate.lastSuccessAt);
  });

  it('runs Finnhub featuresUpdate job and automatically chains Shariah compliance check', async () => {
    let complianceCalled = false;

    const result = await runFeaturesUpdateJob({
      refreshFundamentals: async () => ({
        upsertedCount: 64,
        totalStocks: 64,
      }),
      runComplianceCheck: async () => {
        complianceCalled = true;
        return {
          evaluated: 128,
          compliant: 70,
          non_compliant: 54,
          insufficient_data: 4,
        };
      },
      runComplianceAfterFeatures: true,
    });

    assert.equal(complianceCalled, true);
    assert.equal(result.errors.length, 0);
    assert.equal(result.fundamentals.upsertedCount, 64);
    assert.equal(result.compliance.evaluated, 128);
  });

  it('captures Finnhub errors cleanly without crashing and skips compliance if 0 features updated', async () => {
    let complianceCalled = false;

    const result = await runFeaturesUpdateJob({
      refreshFundamentals: async () => {
        throw new Error('Finnhub 429 rate limit');
      },
      runComplianceCheck: async () => {
        complianceCalled = true;
        return { evaluated: 0 };
      },
      runComplianceAfterFeatures: true,
    });

    assert.equal(complianceCalled, false);
    assert.equal(result.errors.length, 1);
    assert.match(result.errors[0], /Finnhub 429/);

    const status = getCronJobsStatus();
    assert.equal(status.jobs.featuresUpdate.running, false);
    assert.match(status.jobs.featuresUpdate.lastError, /Finnhub 429/);
  });
});
