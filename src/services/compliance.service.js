import crypto from 'crypto';
import { sequelize, Stock, Feature, ComplianceCheck } from '../models/index.js';
import { ApiError } from '../utils/index.js';
import {
  DEBT_LIMIT,
  PROHIBITED_SECTORS,
  STRICT_EXTRA_SECTORS,
  TICKER_BLOCKLIST,
} from '../config/compliance.js';
import {
  dispatchAlertsForRunChanges,
  recordSnapshotAndDetectChange,
} from './complianceAlert.service.js';

// Pre-normalized sets (trimmed and lowercased) for case-insensitive matching
const PROHIBITED_SECTOR_SET = new Set(
  PROHIBITED_SECTORS.map((s) => s.trim().toLowerCase())
);
const STRICT_EXTRA_SECTOR_SET = new Set(
  STRICT_EXTRA_SECTORS.map((s) => s.trim().toLowerCase())
);
const TICKER_BLOCKLIST_SET = new Set(
  TICKER_BLOCKLIST.map((t) => t.trim().toLowerCase())
);

/**
 * Pure single source of truth: derive the overall screening verdict strictly
 * from individual check results so a verdict can never contradict its checks.
 * - Any check failed -> 'non_compliant'
 * - None failed, but any check missing data -> 'insufficient_data'
 * - Every check passed -> 'compliant'
 */
export const deriveVerdictFromChecks = (checks = []) => {
  if (!Array.isArray(checks) || !checks.length) return 'insufficient_data';
  if (checks.some((c) => c.status === 'fail')) return 'non_compliant';
  if (checks.some((c) => c.status === 'insufficient_data')) return 'insufficient_data';
  return 'compliant';
};

/**
 * Evaluate the individual business-activity and debt checks purely from their
 * own inputs and limits (never storing or trusting contradictory flags).
 */
export const computeComplianceChecks = ({ sector, ticker, debtToAssets, mode = 'standard' }) => {
  const normalizedMode = String(mode || 'standard').trim().toLowerCase() === 'strict' ? 'strict' : 'standard';
  const debtLimit = DEBT_LIMIT[normalizedMode] ?? DEBT_LIMIT.standard;
  const rawSector = sector ? String(sector).trim() : '';
  const rawTicker = ticker ? String(ticker).trim().toUpperCase() : '';

  const hasValidSector = rawSector.length > 0;
  const hasValidDebt =
    debtToAssets !== null &&
    debtToAssets !== undefined &&
    String(debtToAssets).trim() !== '' &&
    Number.isFinite(Number(debtToAssets)) &&
    Number(debtToAssets) >= 0;

  const debtNumber = hasValidDebt ? Number(Number(debtToAssets).toFixed(4)) : null;

  // 1. Business activity & sector check
  let sectorStatus = 'insufficient_data';
  let sectorFailReason = null;

  if (hasValidSector) {
    const normalizedSector = rawSector.toLowerCase();
    const normalizedTicker = rawTicker.toLowerCase();
    if (PROHIBITED_SECTOR_SET.has(normalizedSector)) {
      sectorStatus = 'fail';
      sectorFailReason = `Prohibited sector (${rawSector})`;
    } else if (normalizedMode === 'strict' && STRICT_EXTRA_SECTOR_SET.has(normalizedSector)) {
      sectorStatus = 'fail';
      sectorFailReason = `Prohibited sector in strict mode (${rawSector})`;
    } else if (rawTicker && TICKER_BLOCKLIST_SET.has(normalizedTicker)) {
      sectorStatus = 'fail';
      sectorFailReason = `Prohibited business activity for ${rawTicker} (${rawSector})`;
    } else {
      sectorStatus = 'pass';
    }
  }

  // 2. Debt-to-assets check: strictly compare its own number against its own limit
  let debtStatus = 'insufficient_data';
  let debtFailReason = null;

  if (debtNumber !== null) {
    if (debtNumber >= debtLimit) {
      debtStatus = 'fail';
      debtFailReason = `Debt-to-assets (${(debtNumber * 100).toFixed(1)}%) is at or above the ${Math.round(debtLimit * 100)}% ${normalizedMode} limit`;
    } else {
      debtStatus = 'pass';
    }
  }

  const checks = [
    {
      key: 'business_activity',
      name: 'Business activity & sector',
      status: sectorStatus,
      passed: sectorStatus === 'pass',
      value: hasValidSector ? rawSector : null,
      limit: 'Must be a permitted business',
      unit: 'sector',
    },
    {
      key: 'debt_to_assets',
      name: 'Debt to total assets',
      status: debtStatus,
      passed: debtStatus === 'pass',
      value: debtNumber,
      limit: debtLimit,
      unit: 'ratio',
    },
  ];

  const status = deriveVerdictFromChecks(checks);
  const isCompliant = status === 'compliant';
  const limitPct = Math.round(debtLimit * 100);

  let reason;
  let verdictSentence;
  if (status === 'compliant') {
    reason = `Compliant: Sector (${rawSector}) is permitted and debt-to-assets (${(debtNumber * 100).toFixed(1)}%) is below the ${limitPct}% ${normalizedMode} limit.`;
    verdictSentence = `Passed all active ${normalizedMode} checks, including business activity and the ${limitPct}% debt limit.`;
  } else if (status === 'insufficient_data') {
    reason = 'Insufficient data';
    const missingNames = checks
      .filter((c) => c.status === 'insufficient_data')
      .map((c) => c.name.toLowerCase());
    verdictSentence = `Missing ${missingNames.join(' and ')} data, so a screening verdict cannot be issued yet.`;
  } else {
    const reasons = [];
    if (sectorFailReason) reasons.push(sectorFailReason);
    if (debtFailReason) reasons.push(debtFailReason);
    reason = `Non-compliant: ${reasons.join('; ')}.`;

    if (sectorStatus === 'fail' && debtStatus === 'fail') {
      verdictSentence = `Did not pass because its business activity is not permitted and its debt is at or above the ${limitPct}% ${normalizedMode} limit.`;
    } else if (sectorStatus === 'fail') {
      verdictSentence = `Did not pass because its core business activity (${rawSector}) is not permitted under ${normalizedMode} rules.`;
    } else {
      verdictSentence = `Did not pass because its debt-to-assets (${(debtNumber * 100).toFixed(1)}%) is at or above the ${limitPct}% ${normalizedMode} limit.`;
    }
  }

  return {
    mode: normalizedMode,
    debtLimit,
    debtNumber,
    sectorUsed: hasValidSector ? rawSector : null,
    sectorStatus,
    debtStatus,
    checks,
    status,
    isCompliant,
    reason,
    verdictSentence,
  };
};

/**
 * Step 8: Evaluate a single stock's Shariah compliance for a given strictness mode
 * @param {object} stock - Stock record ({ id, ticker, sector })
 * @param {object|null} features - Latest Feature record ({ debt_to_assets })
 * @param {'standard'|'strict'} mode - Screening strictness mode
 * @returns {object} ComplianceCheck attributes ready for DB upsert
 */
export const evaluateStock = (stock, features, mode = 'standard') => {
  const evaluated = computeComplianceChecks({
    sector: stock?.sector,
    ticker: stock?.ticker,
    debtToAssets: features?.debt_to_assets,
    mode,
  });

  return {
    stock_id: stock?.id || null,
    strictness_mode: evaluated.mode,
    is_compliant: evaluated.isCompliant,
    sector_pass: evaluated.sectorStatus === 'pass',
    debt_pass: evaluated.debtStatus === 'pass',
    reason: evaluated.reason,
    debt_to_assets_used: evaluated.debtNumber,
    sector_used: evaluated.sectorUsed,
    checked_at: new Date(),
  };
};

/**
 * Step 9: Run compliance screening across all active stocks for both 'standard' and 'strict' modes
 * Upserts on (stock_id, strictness_mode) and never stops on a single stock failure
 * @returns {Promise<{ evaluated: number, compliant: number, non_compliant: number, insufficient_data: number, by_mode: object }>}
 */
export const runComplianceCheck = async () => {
  const activeStocks = await Stock.findAll({
    where: { is_active: true },
    order: [['ticker', 'ASC']],
  });

  const runId = crypto.randomUUID();
  const runTimestamp = new Date();
  const modes = ['standard', 'strict'];
  let evaluated = 0;
  let compliant = 0;
  let non_compliant = 0;
  let insufficient_data = 0;
  let snapshotsSaved = 0;
  const detectedChanges = [];

  const by_mode = {
    standard: { evaluated: 0, compliant: 0, non_compliant: 0, insufficient_data: 0 },
    strict: { evaluated: 0, compliant: 0, non_compliant: 0, insufficient_data: 0 },
  };

  for (const stock of activeStocks) {
    try {
      // Fetch latest features row for this stock
      const latestFeature = await Feature.findOne({
        where: { stock_id: stock.id },
        order: [['date', 'DESC']],
      });

      const recordsToUpsert = [];
      const modeEvaluations = [];

      for (const mode of modes) {
        const computed = computeComplianceChecks({
          sector: stock?.sector,
          ticker: stock?.ticker,
          debtToAssets: latestFeature?.debt_to_assets,
          mode,
        });

        const checkResult = {
          stock_id: stock?.id || null,
          strictness_mode: computed.mode,
          is_compliant: computed.isCompliant,
          sector_pass: computed.sectorStatus === 'pass',
          debt_pass: computed.debtStatus === 'pass',
          reason: computed.reason,
          debt_to_assets_used: computed.debtNumber,
          sector_used: computed.sectorUsed,
          checked_at: runTimestamp,
        };
        recordsToUpsert.push(checkResult);
        modeEvaluations.push(computed);

        evaluated++;
        by_mode[mode].evaluated++;

        if (checkResult.reason === 'Insufficient data') {
          insufficient_data++;
          non_compliant++;
          by_mode[mode].insufficient_data++;
          by_mode[mode].non_compliant++;
        } else if (checkResult.is_compliant) {
          compliant++;
          by_mode[mode].compliant++;
        } else {
          non_compliant++;
          by_mode[mode].non_compliant++;
        }
      }

      await ComplianceCheck.bulkCreate(recordsToUpsert, {
        updateOnDuplicate: [
          'is_compliant',
          'sector_pass',
          'debt_pass',
          'reason',
          'debt_to_assets_used',
          'sector_used',
          'checked_at',
          'updated_at',
        ],
      });

      // Append dated snapshots (never overwriting old history) & detect changes
      for (const computed of modeEvaluations) {
        const { change } = await recordSnapshotAndDetectChange({
          runId,
          stock,
          evaluated: computed,
          financialDataDate: latestFeature?.date || null,
          checkedAt: runTimestamp,
        });
        snapshotsSaved++;
        if (change) detectedChanges.push(change);
      }
    } catch (err) {
      console.error(`[COMPLIANCE ERROR] Failed for stock ${stock.ticker}:`, err.message);
    }
  }

  let alertDispatch = { alertsCreated: 0, emailsSent: 0 };
  if (detectedChanges.length) {
    try {
      alertDispatch = await dispatchAlertsForRunChanges(detectedChanges);
    } catch (err) {
      console.error('[COMPLIANCE ALERTS ERROR] Failed dispatching alerts:', err.message);
    }
  }

  return {
    run_id: runId,
    evaluated,
    compliant,
    non_compliant,
    insufficient_data,
    snapshots_saved: snapshotsSaved,
    changes_detected: detectedChanges.length,
    alerts_created: alertDispatch.alertsCreated,
    emails_sent: alertDispatch.emailsSent,
    by_mode,
  };
};

/**
 * Format a ComplianceCheck row by re-deriving every check's pass/fail/no-data
 * status strictly from its own value vs limit and deriving the overall verdict
 * strictly from those checks so list, map, certificate, and stock page always agree.
 */
export const formatCompliancePayload = (
  checkRow,
  mode = 'standard',
  financialDataDate = null,
  stockMeta = null
) => {
  if (!checkRow) return null;

  const computed = computeComplianceChecks({
    sector: checkRow.sector_used ?? stockMeta?.sector ?? null,
    ticker: stockMeta?.ticker ?? null,
    debtToAssets: checkRow.debt_to_assets_used,
    mode,
  });

  return {
    is_compliant: computed.isCompliant,
    status: computed.status,
    sector_pass: computed.sectorStatus === 'pass',
    debt_pass: computed.debtStatus === 'pass',
    reason: computed.reason,
    verdict_sentence: computed.verdictSentence,
    debt_to_assets_used: computed.debtNumber,
    debt_limit: computed.debtLimit,
    sector_used: computed.sectorUsed,
    financial_data_date: financialDataDate || null,
    checked_at: checkRow.checked_at,
    checks: computed.checks,
  };
};

/**
 * Step 11: GET /api/v1/stocks/:id/compliance?mode=standard
 * Returns compliance check row for stock in requested mode (default 'standard').
 * Wrong id -> 404. Never evaluated -> compliance: null (not 500).
 * @param {string} id - Stock UUID
 * @param {string} [mode='standard'] - 'standard' or 'strict'
 */
export const getStockComplianceService = async (id, mode = 'standard') => {
  const stock = await Stock.findByPk(id, {
    attributes: ['id', 'ticker', 'name', 'sector'],
  });

  if (!stock) {
    throw new ApiError(404, `Stock not found with ID: ${id}`);
  }

  const strictnessMode =
    String(mode || 'standard').trim().toLowerCase() === 'strict' ? 'strict' : 'standard';

  const [checkRow, latestFeatureRow] = await Promise.all([
    ComplianceCheck.findOne({
      where: {
        stock_id: stock.id,
        strictness_mode: strictnessMode,
      },
      attributes: [
        'is_compliant',
        'sector_pass',
        'debt_pass',
        'reason',
        'debt_to_assets_used',
        'sector_used',
        'checked_at',
      ],
    }),
    Feature.findOne({
      where: { stock_id: stock.id },
      order: [['date', 'DESC']],
      attributes: ['date', 'debt_to_assets', 'market_cap'],
    }),
  ]);

  return {
    stock_id: stock.id,
    ticker: stock.ticker,
    name: stock.name,
    strictness_mode: strictnessMode,
    financial_data_date: latestFeatureRow?.date || null,
    compliance: formatCompliancePayload(
      checkRow,
      strictnessMode,
      latestFeatureRow?.date || null,
      stock
    ),
  };
};

/**
 * Step 12: GET /api/v1/compliance/summary?mode=standard
 * Uses SQL GROUP BY queries to aggregate compliance counts and non-compliant breakdown by reason.
 * @param {string} [mode='standard'] - 'standard' or 'strict'
 */
export const getComplianceSummaryService = async (mode = 'standard') => {
  const strictnessMode =
    String(mode || 'standard').trim().toLowerCase() === 'strict' ? 'strict' : 'standard';

  // 1. GROUP BY status to compute total, compliant, non_compliant, and insufficient_data
  const [statusRows] = await sequelize.query(
    `
    SELECT
      CASE
        WHEN reason = 'Insufficient data' THEN 'insufficient_data'
        WHEN is_compliant = 1 THEN 'compliant'
        ELSE 'non_compliant'
      END AS status_bucket,
      COUNT(*) AS count
    FROM compliance_checks
    WHERE strictness_mode = :mode
    GROUP BY status_bucket
    `,
    { replacements: { mode: strictnessMode } }
  );

  let compliant = 0;
  let nonCompliantOnly = 0;
  let insufficientData = 0;

  for (const row of statusRows) {
    const cnt = Number(row.count) || 0;
    if (row.status_bucket === 'compliant') compliant += cnt;
    else if (row.status_bucket === 'insufficient_data') insufficientData += cnt;
    else nonCompliantOnly += cnt;
  }

  const total = compliant + nonCompliantOnly + insufficientData;
  const non_compliant = nonCompliantOnly;

  // 2. GROUP BY failure category for non-compliant stocks
  const [reasonRows] = await sequelize.query(
    `
    SELECT
      CASE
        WHEN reason = 'Insufficient data' THEN 'Insufficient data'
        WHEN sector_pass = 0 AND debt_pass = 0 THEN 'Both sector and debt ratio failed'
        WHEN sector_pass = 0 THEN 'Sector not permitted'
        WHEN debt_pass = 0 THEN 'Debt ratio exceeded'
        ELSE reason
      END AS reason,
      COUNT(*) AS count
    FROM compliance_checks
    WHERE strictness_mode = :mode AND is_compliant = 0
    GROUP BY
      CASE
        WHEN reason = 'Insufficient data' THEN 'Insufficient data'
        WHEN sector_pass = 0 AND debt_pass = 0 THEN 'Both sector and debt ratio failed'
        WHEN sector_pass = 0 THEN 'Sector not permitted'
        WHEN debt_pass = 0 THEN 'Debt ratio exceeded'
        ELSE reason
      END
    ORDER BY count DESC
    `,
    { replacements: { mode: strictnessMode } }
  );

  const by_reason = reasonRows.map((r) => ({
    reason: r.reason,
    count: Number(r.count) || 0,
  }));

  return {
    mode: strictnessMode,
    total,
    compliant,
    non_compliant,
    insufficient_data: insufficientData,
    by_reason,
  };
};

export default {
  deriveVerdictFromChecks,
  computeComplianceChecks,
  evaluateStock,
  formatCompliancePayload,
  runComplianceCheck,
  getStockComplianceService,
  getComplianceSummaryService,
};
