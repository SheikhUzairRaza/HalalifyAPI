import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUnsubscribeToken,
  DEFAULT_ALERT_SETTINGS,
  detectComplianceChange,
  isWithinWarningBand,
  verifyUnsubscribeToken,
} from '../src/services/complianceAlert.service.js';

const intelMeta = { ticker: 'INTC', name: 'Intel Corporation' };
const appleMeta = { ticker: 'AAPL', name: 'Apple Inc.' };
const amdMeta = { ticker: 'AMD', name: 'Advanced Micro Devices, Inc.' };

const makeSnapshot = ({
  verdict,
  debt = null,
  limit = 0.25,
  sector = 'Semiconductors',
  sectorStatus = 'pass',
  debtStatus = 'pass',
}) => ({
  verdict,
  debt_to_assets: debt,
  debt_limit: limit,
  sector_used: sector,
  checks_json: [
    { key: 'business_activity', status: sectorStatus, value: sector, limit: 'Must be a permitted business' },
    { key: 'debt_to_assets', status: debtStatus, value: debt, limit },
  ],
  reason: 'test',
});

test('DEFAULT_ALERT_SETTINGS keeps email alerts OFF by default', () => {
  assert.equal(DEFAULT_ALERT_SETTINGS.in_app_enabled, true);
  assert.equal(DEFAULT_ALERT_SETTINGS.email_enabled, false);
  assert.equal(DEFAULT_ALERT_SETTINGS.warnings_enabled, true);
});

test('isWithinWarningBand triggers within 2 percentage points below the limit only', () => {
  assert.equal(isWithinWarningBand(0.20, 0.25), false);
  assert.equal(isWithinWarningBand(0.229, 0.25), false);
  assert.equal(isWithinWarningBand(0.23, 0.25), true);
  assert.equal(isWithinWarningBand(0.235, 0.25), true);
  assert.equal(isWithinWarningBand(0.2499, 0.25), true);
  assert.equal(isWithinWarningBand(0.25, 0.25), false); // At limit is Failed, not warning
  assert.equal(isWithinWarningBand(0.31, 0.25), false);
});

test('detectComplianceChange emits Failed verdict change when debt rises above limit', () => {
  const prev = makeSnapshot({ verdict: 'compliant', debt: 0.24, limit: 0.25, debtStatus: 'pass' });
  const curr = makeSnapshot({ verdict: 'non_compliant', debt: 0.31, limit: 0.25, debtStatus: 'fail' });

  const change = detectComplianceChange({
    previousSnapshot: prev,
    currentSnapshot: curr,
    stockMeta: intelMeta,
  });

  assert.ok(change);
  assert.equal(change.change_type, 'verdict_change');
  assert.equal(change.severity, 'failed');
  assert.equal(change.headline, 'Intel moved from Compliant to Failed');
  assert.equal(change.detail_text, 'Debt rose from 24% to 31% (limit 25%)');
  assert.equal(change.factual_summary, 'This stock no longer passes our debt check.');
});

test('detectComplianceChange emits Compliant again when stock passes after failing', () => {
  const prev = makeSnapshot({ verdict: 'non_compliant', debt: 0.31, limit: 0.25, debtStatus: 'fail' });
  const curr = makeSnapshot({ verdict: 'compliant', debt: 0.21, limit: 0.25, debtStatus: 'pass' });

  const change = detectComplianceChange({
    previousSnapshot: prev,
    currentSnapshot: curr,
    stockMeta: amdMeta,
  });

  assert.ok(change);
  assert.equal(change.change_type, 'verdict_change');
  assert.equal(change.severity, 'compliant');
  assert.match(change.headline, /is compliant again$/);
});

test('Close to the limit warning fires ONCE when entering 2-point zone and does NOT repeat until moving away', () => {
  const safe = makeSnapshot({ verdict: 'compliant', debt: 0.20, limit: 0.25 });
  const close1 = makeSnapshot({ verdict: 'compliant', debt: 0.235, limit: 0.25 });
  const close2 = makeSnapshot({ verdict: 'compliant', debt: 0.242, limit: 0.25 });
  const safeAgain = makeSnapshot({ verdict: 'compliant', debt: 0.21, limit: 0.25 });
  const close3 = makeSnapshot({ verdict: 'compliant', debt: 0.238, limit: 0.25 });

  // 20% -> 23.5%: should warn once
  const firstWarn = detectComplianceChange({
    previousSnapshot: safe,
    currentSnapshot: close1,
    stockMeta: appleMeta,
  });
  assert.ok(firstWarn);
  assert.equal(firstWarn.change_type, 'close_to_limit');
  assert.equal(firstWarn.severity, 'warning');
  assert.equal(firstWarn.headline, 'Apple is close to the debt limit');
  assert.equal(firstWarn.detail_text, 'Debt rose from 20% to 23.5% (limit 25%)');

  // 23.5% -> 24.2%: still inside 2-point band -> must NOT duplicate warning
  const repeatedWarn = detectComplianceChange({
    previousSnapshot: close1,
    currentSnapshot: close2,
    stockMeta: appleMeta,
  });
  assert.equal(repeatedWarn, null);

  // 24.2% -> 21%: moved safely away -> no warning
  const movedAway = detectComplianceChange({
    previousSnapshot: close2,
    currentSnapshot: safeAgain,
    stockMeta: appleMeta,
  });
  assert.equal(movedAway, null);

  // 21% -> 23.8%: re-entered warning band after moving away -> warn again
  const reWarn = detectComplianceChange({
    previousSnapshot: safeAgain,
    currentSnapshot: close3,
    stockMeta: appleMeta,
  });
  assert.ok(reWarn);
  assert.equal(reWarn.change_type, 'close_to_limit');
});

test('Missing data on one run marks Data not available (never Failed) and ignores false recovery on next run', () => {
  const compliant = makeSnapshot({ verdict: 'compliant', debt: 0.18, limit: 0.25 });
  const missing = makeSnapshot({
    verdict: 'insufficient_data',
    debt: null,
    limit: 0.25,
    debtStatus: 'insufficient_data',
  });

  // Run with missing data -> Data not available (NOT Failed)
  const missingChange = detectComplianceChange({
    previousSnapshot: compliant,
    currentSnapshot: missing,
    stockMeta: appleMeta,
  });
  assert.ok(missingChange);
  assert.equal(missingChange.change_type, 'data_unavailable');
  assert.equal(missingChange.severity, 'data_unavailable');

  // Next run restores Compliant -> same as lastKnownSnapshot -> NO spurious recovery alert
  const restored = detectComplianceChange({
    previousSnapshot: missing,
    lastKnownSnapshot: compliant,
    currentSnapshot: compliant,
    stockMeta: appleMeta,
  });
  assert.equal(restored, null);
});

test('Unsubscribe token round-trips user id and rejects tampered tokens', () => {
  const token = buildUnsubscribeToken('user-uuid-1234');
  assert.equal(verifyUnsubscribeToken(token), 'user-uuid-1234');
  assert.throws(() => verifyUnsubscribeToken(`${token}tampered`));
});
