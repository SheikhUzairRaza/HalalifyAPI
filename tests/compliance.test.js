import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeComplianceChecks,
  deriveVerdictFromChecks,
  evaluateStock,
  formatCompliancePayload,
} from '../src/services/compliance.service.js';

describe('Shariah Compliance Single-Source-of-Truth Rules', () => {
  it('passes a permitted stock below the 25% strict debt limit (e.g. Abbott at 8.4%)', () => {
    const result = computeComplianceChecks({
      ticker: 'ABT',
      sector: 'Health Care',
      debtToAssets: 0.084,
      mode: 'strict',
    });

    const businessCheck = result.checks.find((c) => c.key === 'business_activity');
    const debtCheck = result.checks.find((c) => c.key === 'debt_to_assets');

    assert.equal(businessCheck.status, 'pass');
    assert.equal(debtCheck.status, 'pass');
    assert.equal(debtCheck.value, 0.084);
    assert.equal(debtCheck.limit, 0.25);
    assert.equal(result.status, 'compliant');
    assert.equal(result.isCompliant, true);
    assert.match(result.verdictSentence, /passed all active strict checks/i);
  });

  it('fails a stock exactly at the 25% strict debt limit (0.25)', () => {
    const result = computeComplianceChecks({
      ticker: 'TEST25',
      sector: 'Technology',
      debtToAssets: 0.25,
      mode: 'strict',
    });

    const debtCheck = result.checks.find((c) => c.key === 'debt_to_assets');
    assert.equal(debtCheck.status, 'fail');
    assert.equal(result.status, 'non_compliant');
    assert.equal(result.isCompliant, false);
    assert.match(result.verdictSentence, /25\.0%.*25% strict limit/i);
  });

  it('fails a stock just above the 25% strict debt limit (0.251)', () => {
    const result = computeComplianceChecks({
      ticker: 'TEST251',
      sector: 'Technology',
      debtToAssets: 0.251,
      mode: 'strict',
    });

    const debtCheck = result.checks.find((c) => c.key === 'debt_to_assets');
    assert.equal(debtCheck.status, 'fail');
    assert.equal(result.status, 'non_compliant');
    assert.equal(result.isCompliant, false);
  });

  it('passes a stock just below 25% in strict mode (0.2499)', () => {
    const result = computeComplianceChecks({
      ticker: 'TEST249',
      sector: 'Technology',
      debtToAssets: 0.2499,
      mode: 'strict',
    });

    const debtCheck = result.checks.find((c) => c.key === 'debt_to_assets');
    assert.equal(debtCheck.status, 'pass');
    assert.equal(result.status, 'compliant');
    assert.equal(result.isCompliant, true);
  });

  it('marks a stock with no debt figure as insufficient_data (never failed)', () => {
    const result = computeComplianceChecks({
      ticker: 'NODATA',
      sector: 'Technology',
      debtToAssets: null,
      mode: 'strict',
    });

    const businessCheck = result.checks.find((c) => c.key === 'business_activity');
    const debtCheck = result.checks.find((c) => c.key === 'debt_to_assets');

    assert.equal(businessCheck.status, 'pass');
    assert.equal(debtCheck.status, 'insufficient_data');
    assert.notEqual(debtCheck.status, 'fail');
    assert.equal(result.status, 'insufficient_data');
    assert.equal(result.isCompliant, false);
    assert.equal(result.reason, 'Insufficient data');
  });

  it('marks prohibited sector + missing debt as non_compliant while keeping debt as insufficient_data (not failed)', () => {
    const result = computeComplianceChecks({
      ticker: 'JPM',
      sector: 'Banking',
      debtToAssets: null,
      mode: 'standard',
    });

    const businessCheck = result.checks.find((c) => c.key === 'business_activity');
    const debtCheck = result.checks.find((c) => c.key === 'debt_to_assets');

    assert.equal(businessCheck.status, 'fail');
    assert.equal(debtCheck.status, 'insufficient_data');
    assert.equal(result.status, 'non_compliant');
    assert.equal(result.isCompliant, false);
  });

  it('re-derives check statuses and overall verdict in formatCompliancePayload so contradictions are impossible', () => {
    // Even if a stale DB row has contradictory booleans, payload is strictly derived from values & limits
    const staleRow = {
      is_compliant: true,
      sector_pass: true,
      debt_pass: false, // contradictory with 0.084 < 0.25!
      reason: 'Stale reason',
      debt_to_assets_used: 0.084,
      sector_used: 'Health Care',
      checked_at: new Date('2026-12-20T15:00:00Z'),
    };

    const payload = formatCompliancePayload(staleRow, 'strict', '2026-12-18', {
      ticker: 'ABT',
      sector: 'Health Care',
    });

    const debtCheck = payload.checks.find((c) => c.key === 'debt_to_assets');
    assert.equal(debtCheck.status, 'pass');
    assert.equal(payload.debt_pass, true);
    assert.equal(payload.status, 'compliant');
    assert.equal(payload.is_compliant, true);
  });

  it('evaluateStock and deriveVerdictFromChecks agree on standard 33% boundary', () => {
    const atLimit = evaluateStock(
      { id: '1', ticker: 'LIM33', sector: 'Technology' },
      { debt_to_assets: 0.33 },
      'standard'
    );
    assert.equal(atLimit.debt_pass, false);
    assert.equal(atLimit.is_compliant, false);

    assert.equal(
      deriveVerdictFromChecks([{ status: 'pass' }, { status: 'fail' }]),
      'non_compliant'
    );
    assert.equal(
      deriveVerdictFromChecks([{ status: 'pass' }, { status: 'insufficient_data' }]),
      'insufficient_data'
    );
    assert.equal(
      deriveVerdictFromChecks([{ status: 'pass' }, { status: 'pass' }]),
      'compliant'
    );
  });
});
