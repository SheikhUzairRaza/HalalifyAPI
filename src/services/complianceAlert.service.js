import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { Op } from 'sequelize';
import {
  ComplianceAlert,
  ComplianceChange,
  ComplianceSnapshot,
  Stock,
  User,
  UserAlertSettings,
  Watchlist,
} from '../models/index.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/index.js';
import { sendComplianceSummaryEmail } from './mail.service.js';

export const WARNING_MARGIN = 0.02; // Within 2 percentage points of the limit (e.g., 23%–24.99% of 25%)

export const DEFAULT_ALERT_SETTINGS = Object.freeze({
  in_app_enabled: true,
  email_enabled: false, // Off by default
  warnings_enabled: true,
});

export const formatRatioPct = (ratio) => {
  const num = Number(ratio);
  if (!Number.isFinite(num)) return null;
  const pct = num * 100;
  return Number.isInteger(Math.round(pct * 10) / 10)
    ? `${Math.round(pct)}%`
    : `${pct.toFixed(1).replace(/\.0$/, '')}%`;
};

export const formatShortStockName = (stock) => {
  const raw = String(stock?.name || stock?.ticker || 'This stock').trim();
  const cleaned = raw
    .replace(/\s*\([A-Z]{2}\)\s*$/i, '')
    .replace(/\s+Class\s+[A-Z]\s+Common\s+Stock\b/gi, '')
    .replace(/\s+Common\s+Stock\b/gi, '')
    .replace(/,?\s+(Inc\.?|Corporation|Corp\.?|Company|Co\.?|Ltd\.?|plc)\s*$/i, '')
    .trim();
  return cleaned || String(stock?.ticker || 'This stock').toUpperCase();
};

export const verdictLabel = (verdict) => {
  if (verdict === 'compliant') return 'Compliant';
  if (verdict === 'non_compliant') return 'Failed';
  return 'Data not available';
};

/**
 * Checks whether a passing ratio is within 2 percentage points of its limit
 * (e.g. debt >= 0.23 and < 0.25 for a 0.25 limit).
 */
export const isWithinWarningBand = (value, limit, margin = WARNING_MARGIN) => {
  const v = Number(value);
  const l = Number(limit);
  if (!Number.isFinite(v) || !Number.isFinite(l) || l <= 0) return false;
  return v < l && v >= l - margin - 1e-9;
};

/**
 * Pure change detector comparing a stock's new snapshot against its previous snapshot
 * (plus the last non-missing snapshot to ignore 1-run missing-data glitches).
 *
 * Rules enforced:
 * 1. First snapshot ever -> baseline only (no change).
 * 2. Missing data on this run -> NEVER marked Failed; emits `data_unavailable` only if
 *    the previous run had a real verdict, and never causes a false recovery alert if the
 *    next run returns to the same pre-gap verdict.
 * 3. Verdict change (e.g. Compliant -> Failed, Failed -> Compliant) -> `verdict_change`.
 * 4. "Close to the limit" warning when passing debt moves within 2 points of its limit ->
 *    emitted ONCE until debt moves safely away (< limit - 0.02) again.
 */
export const detectComplianceChange = ({
  previousSnapshot,
  lastKnownSnapshot = null,
  currentSnapshot,
  stockMeta = {},
}) => {
  if (!previousSnapshot || !currentSnapshot) return null;

  const shortName = formatShortStockName(stockMeta);
  const prevVerdict = previousSnapshot.verdict;
  const currVerdict = currentSnapshot.verdict;

  const prevDebt =
    previousSnapshot.debt_to_assets !== null && previousSnapshot.debt_to_assets !== undefined
      ? Number(previousSnapshot.debt_to_assets)
      : null;
  const currDebt =
    currentSnapshot.debt_to_assets !== null && currentSnapshot.debt_to_assets !== undefined
      ? Number(currentSnapshot.debt_to_assets)
      : null;
  const currLimit =
    currentSnapshot.debt_limit !== null && currentSnapshot.debt_limit !== undefined
      ? Number(currentSnapshot.debt_limit)
      : null;
  const prevLimit =
    previousSnapshot.debt_limit !== null && previousSnapshot.debt_limit !== undefined
      ? Number(previousSnapshot.debt_limit)
      : currLimit;

  const currChecks = Array.isArray(currentSnapshot.checks_json) ? currentSnapshot.checks_json : [];
  const sectorCheck = currChecks.find((c) => c.key === 'business_activity');
  const debtCheck = currChecks.find((c) => c.key === 'debt_to_assets');

  // Case A: Current run is missing financial data -> NEVER mark Failed
  if (currVerdict === 'insufficient_data') {
    if (prevVerdict === 'insufficient_data') return null;

    return {
      change_type: 'data_unavailable',
      severity: 'data_unavailable',
      previous_verdict: prevVerdict,
      current_verdict: currVerdict,
      check_key: debtCheck?.status === 'insufficient_data' ? 'debt_to_assets' : 'business_activity',
      previous_value: prevDebt !== null ? String(prevDebt) : previousSnapshot.sector_used || null,
      current_value: null,
      limit_value: currLimit !== null ? String(currLimit) : null,
      headline: `${shortName} data is temporarily unavailable`,
      detail_text: 'Latest financial figures were missing on this run; verdict marked Data not available.',
      factual_summary: 'Financial data for this stock was not available on the latest update.',
    };
  }

  // Case B: Previous run was a 1-run missing-data blip -> compare against lastKnownSnapshot
  // so a temporary missing-data run never creates a false change when data returns unchanged.
  let baselineSnapshot = previousSnapshot;
  if (prevVerdict === 'insufficient_data' && lastKnownSnapshot) {
    if (lastKnownSnapshot.verdict === currVerdict) {
      // Returned to the exact same verdict as before the missing-data glitch -> ignore verdict change,
      // but still check if debt silently crossed into the warning band compared to lastKnownSnapshot.
      baselineSnapshot = lastKnownSnapshot;
    } else {
      baselineSnapshot = lastKnownSnapshot;
    }
  }

  const baseVerdict = baselineSnapshot.verdict;
  const baseDebt =
    baselineSnapshot.debt_to_assets !== null && baselineSnapshot.debt_to_assets !== undefined
      ? Number(baselineSnapshot.debt_to_assets)
      : null;
  const baseLimit =
    baselineSnapshot.debt_limit !== null && baselineSnapshot.debt_limit !== undefined
      ? Number(baselineSnapshot.debt_limit)
      : currLimit;

  // Case C: Real verdict change
  if (baseVerdict !== currVerdict) {
    const limitPct = formatRatioPct(currLimit);
    const prevPct = formatRatioPct(baseDebt);
    const currPct = formatRatioPct(currDebt);

    if (currVerdict === 'non_compliant') {
      const debtFailed = debtCheck?.status === 'fail';
      const sectorFailed = sectorCheck?.status === 'fail';
      let detailText = currentSnapshot.reason || 'Failed an active compliance check.';
      let factualSummary = 'This stock no longer passes our compliance checks.';
      let checkKey = 'debt_to_assets';

      if (debtFailed && !sectorFailed && currPct && limitPct) {
        detailText = prevPct
          ? `Debt rose from ${prevPct} to ${currPct} (limit ${limitPct})`
          : `Debt reached ${currPct} (limit ${limitPct})`;
        factualSummary = 'This stock no longer passes our debt check.';
        checkKey = 'debt_to_assets';
      } else if (sectorFailed && !debtFailed) {
        detailText = `Business activity (${currentSnapshot.sector_used || 'sector'}) is not permitted`;
        factualSummary = 'This stock no longer passes our business activity check.';
        checkKey = 'business_activity';
      } else if (debtFailed && sectorFailed) {
        detailText = `Business activity is not permitted and debt is ${currPct || 'above limit'} (limit ${limitPct || '—'})`;
        factualSummary = 'This stock no longer passes our business activity and debt checks.';
        checkKey = 'debt_to_assets';
      }

      const headline =
        baseVerdict === 'compliant'
          ? `${shortName} moved from Compliant to Failed`
          : `${shortName} moved to Failed`;

      return {
        change_type: 'verdict_change',
        severity: 'failed',
        previous_verdict: baseVerdict,
        current_verdict: currVerdict,
        check_key: checkKey,
        previous_value:
          checkKey === 'debt_to_assets'
            ? baseDebt !== null ? String(baseDebt) : null
            : baselineSnapshot.sector_used || null,
        current_value:
          checkKey === 'debt_to_assets'
            ? currDebt !== null ? String(currDebt) : null
            : currentSnapshot.sector_used || null,
        limit_value:
          checkKey === 'debt_to_assets'
            ? currLimit !== null ? String(currLimit) : null
            : 'Permitted business',
        headline,
        detail_text: detailText,
        factual_summary: factualSummary,
      };
    }

    if (currVerdict === 'compliant') {
      const headline =
        baseVerdict === 'non_compliant'
          ? `${shortName} is compliant again`
          : `${shortName} is now Compliant`;
      const detailText =
        prevPct && currPct && limitPct
          ? `Debt moved from ${prevPct} to ${currPct} (limit ${limitPct})`
          : `Passed all active checks${limitPct ? ` (debt limit ${limitPct})` : ''}`;

      return {
        change_type: 'verdict_change',
        severity: 'compliant',
        previous_verdict: baseVerdict,
        current_verdict: currVerdict,
        check_key: 'debt_to_assets',
        previous_value: baseDebt !== null ? String(baseDebt) : null,
        current_value: currDebt !== null ? String(currDebt) : null,
        limit_value: currLimit !== null ? String(currLimit) : null,
        headline,
        detail_text: detailText,
        factual_summary: 'This stock now passes all active screening checks.',
      };
    }
  }

  // Case D: Still Compliant, check if debt moved into the "Close to the limit" 2-point band.
  // Send ONLY ONCE until value moves safely away (< limit - 0.02) again.
  if (currVerdict === 'compliant' && isWithinWarningBand(currDebt, currLimit)) {
    const wasAlreadyClose =
      baseVerdict === 'compliant' && isWithinWarningBand(baseDebt, baseLimit);

    if (!wasAlreadyClose) {
      const prevPct = formatRatioPct(baseDebt);
      const currPct = formatRatioPct(currDebt);
      const limitPct = formatRatioPct(currLimit);
      const detailText = prevPct
        ? `Debt rose from ${prevPct} to ${currPct} (limit ${limitPct})`
        : `Debt is ${currPct} (limit ${limitPct})`;

      return {
        change_type: 'close_to_limit',
        severity: 'warning',
        previous_verdict: baseVerdict,
        current_verdict: currVerdict,
        check_key: 'debt_to_assets',
        previous_value: baseDebt !== null ? String(baseDebt) : null,
        current_value: currDebt !== null ? String(currDebt) : null,
        limit_value: currLimit !== null ? String(currLimit) : null,
        headline: `${shortName} is close to the debt limit`,
        detail_text: detailText,
        factual_summary: `Debt is within 2 percentage points of the ${limitPct} limit.`,
      };
    }
  }

  return null;
};

/**
 * Generate signed one-click email unsubscribe token (valid 90 days)
 */
export const buildUnsubscribeToken = (userId) =>
  jwt.sign({ sub: userId, purpose: 'compliance_alert_unsubscribe' }, env.jwt.refreshSecret, {
    expiresIn: '90d',
  });

export const verifyUnsubscribeToken = (token) => {
  try {
    const decoded = jwt.verify(token, env.jwt.refreshSecret);
    if (decoded?.purpose !== 'compliance_alert_unsubscribe' || !decoded?.sub) {
      throw new Error('Invalid token purpose');
    }
    return decoded.sub;
  } catch {
    throw new ApiError(400, 'This unsubscribe link is invalid or has expired.');
  }
};

/**
 * Append a new dated ComplianceSnapshot for a stock/mode and record a ComplianceChange
 * if a meaningful change occurred compared to prior snapshots.
 * NEVER overwrites existing snapshots.
 */
export const recordSnapshotAndDetectChange = async ({
  runId = crypto.randomUUID(),
  stock,
  evaluated,
  financialDataDate = null,
  checkedAt = new Date(),
}) => {
  // Fetch the latest snapshot AND the latest non-missing snapshot before inserting the new one
  const [previousSnapshot, lastKnownSnapshot] = await Promise.all([
    ComplianceSnapshot.findOne({
      where: { stock_id: stock.id, strictness_mode: evaluated.mode },
      order: [['checked_at', 'DESC'], ['created_at', 'DESC']],
    }),
    ComplianceSnapshot.findOne({
      where: {
        stock_id: stock.id,
        strictness_mode: evaluated.mode,
        verdict: { [Op.ne]: 'insufficient_data' },
      },
      order: [['checked_at', 'DESC'], ['created_at', 'DESC']],
    }),
  ]);

  const currentSnapshot = await ComplianceSnapshot.create({
    run_id: runId,
    stock_id: stock.id,
    strictness_mode: evaluated.mode,
    verdict: evaluated.status,
    checks_json: evaluated.checks,
    debt_to_assets: evaluated.debtNumber,
    debt_limit: evaluated.debtLimit,
    sector_used: evaluated.sectorUsed,
    reason: evaluated.reason,
    financial_data_date: financialDataDate || null,
    checked_at: checkedAt,
  });

  const detected = detectComplianceChange({
    previousSnapshot: previousSnapshot?.get({ plain: true }) || null,
    lastKnownSnapshot: lastKnownSnapshot?.get({ plain: true }) || null,
    currentSnapshot: currentSnapshot.get({ plain: true }),
    stockMeta: stock,
  });

  if (!detected) {
    return { snapshot: currentSnapshot, change: null };
  }

  const change = await ComplianceChange.create({
    run_id: runId,
    stock_id: stock.id,
    strictness_mode: evaluated.mode,
    previous_snapshot_id: previousSnapshot?.id || null,
    current_snapshot_id: currentSnapshot.id,
    ...detected,
    financial_data_date: financialDataDate || null,
    detected_at: checkedAt,
  });

  return { snapshot: currentSnapshot, change };
};

/**
 * Create deduplicated alerts for users who watch or hold any changed stock in a run,
 * and send ONE summary email per run for opted-in users.
 */
export const dispatchAlertsForRunChanges = async (
  changes = [],
  { extraWatchedByUser = new Map(), baseUrl = '' } = {}
) => {
  if (!Array.isArray(changes) || !changes.length) {
    return { alertsCreated: 0, emailsSent: 0 };
  }

  const stockIds = [...new Set(changes.map((c) => c.stock_id))];
  const [watchlistRows, stockRows] = await Promise.all([
    Watchlist.findAll({
      where: { stock_id: { [Op.in]: stockIds } },
      attributes: ['user_id', 'stock_id'],
    }),
    Stock.findAll({
      where: { id: { [Op.in]: stockIds } },
      attributes: ['id', 'ticker', 'name', 'logo_url'],
    }),
  ]);

  const stockById = new Map(stockRows.map((s) => [s.id, s.get({ plain: true })]));

  // Map stock_id -> Set(user_id) combining Watchlist + any saved portfolio entries
  const usersByStock = new Map();
  const addSubscriber = (stockId, userId) => {
    if (!stockId || !userId) return;
    if (!usersByStock.has(stockId)) usersByStock.set(stockId, new Set());
    usersByStock.get(stockId).add(userId);
  };

  for (const row of watchlistRows) {
    addSubscriber(row.stock_id, row.user_id);
  }
  for (const [userId, ids] of extraWatchedByUser.entries()) {
    for (const stockId of ids) addSubscriber(stockId, userId);
  }

  const allUserIds = [
    ...new Set([...usersByStock.values()].flatMap((set) => [...set])),
  ];
  if (!allUserIds.length) {
    return { alertsCreated: 0, emailsSent: 0 };
  }

  const [users, settingsRows] = await Promise.all([
    User.findAll({
      where: { id: { [Op.in]: allUserIds } },
      attributes: ['id', 'name', 'email', 'screening_strictness'],
    }),
    UserAlertSettings.findAll({
      where: { user_id: { [Op.in]: allUserIds } },
    }),
  ]);

  const userById = new Map(users.map((u) => [u.id, u.get({ plain: true })]));
  const settingsByUserId = new Map(
    settingsRows.map((s) => [s.user_id, s.get({ plain: true })])
  );

  const alertsToInsert = [];
  const emailQueueByUser = new Map();

  for (const change of changes) {
    const subscriberIds = usersByStock.get(change.stock_id);
    if (!subscriberIds || !subscriberIds.size) continue;

    for (const userId of subscriberIds) {
      const user = userById.get(userId);
      if (!user) continue;

      // Match the user's active screening mode (defaults to 'standard')
      const userMode = user.screening_strictness === 'strict' ? 'strict' : 'standard';
      if (change.strictness_mode !== userMode) continue;

      const prefs = settingsByUserId.get(userId) || DEFAULT_ALERT_SETTINGS;

      // Respect "Close to the limit" warnings toggle
      if (change.change_type === 'close_to_limit' && !prefs.warnings_enabled) {
        continue;
      }

      if (prefs.in_app_enabled) {
        alertsToInsert.push({
          user_id: userId,
          stock_id: change.stock_id,
          change_id: change.id,
          is_read: false,
        });
      }

      // Queue for ONE summary email per run (only if user opted in; OFF by default)
      if (prefs.email_enabled && user.email) {
        if (!emailQueueByUser.has(userId)) emailQueueByUser.set(userId, []);
        emailQueueByUser.get(userId).push({
          ...change.get?.({ plain: true }) || change,
          stock: stockById.get(change.stock_id) || null,
        });
      }
    }
  }

  let alertsCreated = 0;
  if (alertsToInsert.length) {
    const inserted = await ComplianceAlert.bulkCreate(alertsToInsert, {
      ignoreDuplicates: true,
    });
    alertsCreated = inserted.length;
  }

  let emailsSent = 0;
  const publicApiOrigin =
    baseUrl || process.env.PUBLIC_API_URL || `http://localhost:${env.port}`;

  for (const [userId, items] of emailQueueByUser.entries()) {
    const user = userById.get(userId);
    if (!user?.email || !items.length) continue;

    const token = buildUnsubscribeToken(userId);
    const unsubscribeUrl = `${publicApiOrigin.replace(/\/+$/, '')}/api/v1/alerts/unsubscribe?token=${encodeURIComponent(token)}`;
    const result = await sendComplianceSummaryEmail({
      to: user.email,
      name: user.name || 'Member',
      items,
      unsubscribeUrl,
    });

    if (result?.success) {
      emailsSent += 1;
      const changeIds = items.map((i) => i.id).filter(Boolean);
      if (changeIds.length) {
        await ComplianceAlert.update(
          { emailed_at: new Date() },
          { where: { user_id: userId, change_id: { [Op.in]: changeIds } } }
        );
      }
    }
  }

  return { alertsCreated, emailsSent };
};

/**
 * GET /api/v1/alerts — newest first, with unread count and watchlist presence flag
 */
export const getMyAlertsService = async (userId, { limit = 50 } = {}) => {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);

  const [rows, unreadCount, watchlistCount] = await Promise.all([
    ComplianceAlert.findAll({
      where: { user_id: userId },
      include: [
        {
          model: Stock,
          as: 'stock',
          attributes: ['id', 'ticker', 'name', 'sector', 'logo_url'],
        },
        {
          model: ComplianceChange,
          as: 'change',
          attributes: [
            'id',
            'strictness_mode',
            'change_type',
            'severity',
            'previous_verdict',
            'current_verdict',
            'check_key',
            'previous_value',
            'current_value',
            'limit_value',
            'headline',
            'detail_text',
            'factual_summary',
            'financial_data_date',
            'detected_at',
          ],
        },
      ],
      order: [
        [{ model: ComplianceChange, as: 'change' }, 'detected_at', 'DESC'],
        ['created_at', 'DESC'],
      ],
      limit: safeLimit,
    }),
    ComplianceAlert.count({
      where: { user_id: userId, is_read: false },
    }),
    Watchlist.count({
      where: { user_id: userId },
    }),
  ]);

  const alerts = rows.map((row) => {
    const plain = row.get({ plain: true });
    return {
      id: plain.id,
      is_read: Boolean(plain.is_read),
      read_at: plain.read_at || null,
      created_at: plain.created_at,
      stock: plain.stock
        ? {
            id: plain.stock.id,
            ticker: plain.stock.ticker,
            name: plain.stock.name,
            short_name: formatShortStockName(plain.stock),
            sector: plain.stock.sector,
            logo_url: plain.stock.logo_url || null,
          }
        : null,
      change: plain.change || null,
    };
  });

  return {
    unread_count: unreadCount,
    has_watchlist: watchlistCount > 0,
    alerts,
  };
};

/**
 * PATCH /api/v1/alerts/:id/read — mark one alert read (or unread for Undo)
 */
export const markAlertReadService = async (userId, alertId, isRead = true) => {
  const alert = await ComplianceAlert.findOne({
    where: { id: alertId, user_id: userId },
  });

  if (!alert) {
    throw new ApiError(404, 'Alert not found');
  }

  alert.is_read = Boolean(isRead);
  alert.read_at = isRead ? new Date() : null;
  await alert.save();

  const unreadCount = await ComplianceAlert.count({
    where: { user_id: userId, is_read: false },
  });

  return {
    id: alert.id,
    is_read: alert.is_read,
    read_at: alert.read_at,
    unread_count: unreadCount,
  };
};

/**
 * PATCH /api/v1/alerts/read-all — mark all alerts read for user
 */
export const markAllAlertsReadService = async (userId) => {
  const [updated] = await ComplianceAlert.update(
    { is_read: true, read_at: new Date() },
    { where: { user_id: userId, is_read: false } }
  );

  return {
    updated_count: updated,
    unread_count: 0,
  };
};

/**
 * GET /api/v1/alerts/settings
 */
export const getAlertSettingsService = async (userId) => {
  const existing = await UserAlertSettings.findOne({ where: { user_id: userId } });
  if (!existing) {
    return { ...DEFAULT_ALERT_SETTINGS };
  }
  return {
    in_app_enabled: Boolean(existing.in_app_enabled),
    email_enabled: Boolean(existing.email_enabled),
    warnings_enabled: Boolean(existing.warnings_enabled),
  };
};

/**
 * PATCH /api/v1/alerts/settings
 */
export const updateAlertSettingsService = async (userId, updates = {}) => {
  const [settings] = await UserAlertSettings.findOrCreate({
    where: { user_id: userId },
    defaults: { user_id: userId, ...DEFAULT_ALERT_SETTINGS },
  });

  if (typeof updates.in_app_enabled === 'boolean') {
    settings.in_app_enabled = updates.in_app_enabled;
  }
  if (typeof updates.email_enabled === 'boolean') {
    settings.email_enabled = updates.email_enabled;
  }
  if (typeof updates.warnings_enabled === 'boolean') {
    settings.warnings_enabled = updates.warnings_enabled;
  }

  await settings.save();

  return {
    in_app_enabled: Boolean(settings.in_app_enabled),
    email_enabled: Boolean(settings.email_enabled),
    warnings_enabled: Boolean(settings.warnings_enabled),
  };
};

/**
 * GET /api/v1/alerts/unsubscribe?token=...
 */
export const unsubscribeEmailAlertsService = async (token) => {
  const userId = verifyUnsubscribeToken(token);
  await updateAlertSettingsService(userId, { email_enabled: false });
  return { unsubscribed: true };
};

/**
 * GET /api/v1/stocks/:id/compliance/history?mode=standard
 * Returns dated snapshots oldest-to-newest for the Stock page timeline + latest change card.
 */
export const getStockComplianceHistoryService = async (stockId, mode = 'standard', limit = 24) => {
  const stock = await Stock.findByPk(stockId, {
    attributes: ['id', 'ticker', 'name', 'sector', 'logo_url'],
  });

  if (!stock) {
    throw new ApiError(404, `Stock not found with ID: ${stockId}`);
  }

  const strictnessMode =
    String(mode || 'standard').trim().toLowerCase() === 'strict' ? 'strict' : 'standard';
  const safeLimit = Math.min(Math.max(Number(limit) || 24, 1), 60);

  const [snapshotRows, recentChangeRow] = await Promise.all([
    ComplianceSnapshot.findAll({
      where: { stock_id: stock.id, strictness_mode: strictnessMode },
      order: [['checked_at', 'DESC'], ['created_at', 'DESC']],
      limit: safeLimit,
    }),
    ComplianceChange.findOne({
      where: { stock_id: stock.id, strictness_mode: strictnessMode },
      order: [['detected_at', 'DESC'], ['created_at', 'DESC']],
    }),
  ]);

  // Reverse so timeline renders chronologically (left = oldest, right = newest)
  const snapshots = snapshotRows.reverse().map((row) => {
    const plain = row.get({ plain: true });
    return {
      id: plain.id,
      run_id: plain.run_id,
      verdict: plain.verdict,
      verdict_label: verdictLabel(plain.verdict),
      checks: Array.isArray(plain.checks_json) ? plain.checks_json : [],
      debt_to_assets: plain.debt_to_assets !== null ? Number(plain.debt_to_assets) : null,
      debt_limit: plain.debt_limit !== null ? Number(plain.debt_limit) : null,
      sector_used: plain.sector_used || null,
      reason: plain.reason,
      financial_data_date: plain.financial_data_date || null,
      checked_at: plain.checked_at,
    };
  });

  const recentChange = recentChangeRow ? recentChangeRow.get({ plain: true }) : null;

  return {
    stock_id: stock.id,
    ticker: stock.ticker,
    name: stock.name,
    short_name: formatShortStockName(stock),
    strictness_mode: strictnessMode,
    recent_change: recentChange
      ? {
          id: recentChange.id,
          change_type: recentChange.change_type,
          severity: recentChange.severity,
          previous_verdict: recentChange.previous_verdict,
          current_verdict: recentChange.current_verdict,
          check_key: recentChange.check_key,
          previous_value: recentChange.previous_value,
          current_value: recentChange.current_value,
          limit_value: recentChange.limit_value,
          headline: recentChange.headline,
          detail_text: recentChange.detail_text,
          factual_summary: recentChange.factual_summary,
          financial_data_date: recentChange.financial_data_date,
          detected_at: recentChange.detected_at,
        }
      : null,
    snapshots,
  };
};

export default {
  WARNING_MARGIN,
  DEFAULT_ALERT_SETTINGS,
  isWithinWarningBand,
  detectComplianceChange,
  buildUnsubscribeToken,
  verifyUnsubscribeToken,
  recordSnapshotAndDetectChange,
  dispatchAlertsForRunChanges,
  getMyAlertsService,
  markAlertReadService,
  markAllAlertsReadService,
  getAlertSettingsService,
  updateAlertSettingsService,
  unsubscribeEmailAlertsService,
  getStockComplianceHistoryService,
};
