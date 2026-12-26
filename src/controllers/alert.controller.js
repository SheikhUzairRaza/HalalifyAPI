import { asyncHandler, ApiResponse, ApiError } from '../utils/index.js';
import {
  getAlertSettingsService,
  getMyAlertsService,
  markAlertReadService,
  markAllAlertsReadService,
  unsubscribeEmailAlertsService,
  updateAlertSettingsService,
} from '../services/complianceAlert.service.js';

/**
 * GET /api/v1/alerts
 */
export const getMyAlerts = asyncHandler(async (req, res) => {
  const result = await getMyAlertsService(req.user.id, {
    limit: req.query.limit,
  });
  return new ApiResponse(200, result, 'Alerts retrieved successfully').send(res);
});

/**
 * PATCH /api/v1/alerts/:id/read
 */
export const markAlertRead = asyncHandler(async (req, res) => {
  const isRead = req.body?.is_read !== undefined ? Boolean(req.body.is_read) : true;
  const result = await markAlertReadService(req.user.id, req.params.id, isRead);
  return new ApiResponse(
    200,
    result,
    isRead ? 'Alert marked as read' : 'Alert marked as unread'
  ).send(res);
});

/**
 * PATCH /api/v1/alerts/read-all
 */
export const markAllAlertsRead = asyncHandler(async (req, res) => {
  const result = await markAllAlertsReadService(req.user.id);
  return new ApiResponse(200, result, 'All alerts marked as read').send(res);
});

/**
 * GET /api/v1/alerts/settings
 */
export const getAlertSettings = asyncHandler(async (req, res) => {
  const settings = await getAlertSettingsService(req.user.id);
  return new ApiResponse(200, { settings }, 'Alert settings retrieved successfully').send(res);
});

/**
 * PATCH /api/v1/alerts/settings
 */
export const updateAlertSettings = asyncHandler(async (req, res) => {
  const { in_app_enabled, email_enabled, warnings_enabled } = req.body || {};
  const updates = {};
  if (in_app_enabled !== undefined) {
    if (typeof in_app_enabled !== 'boolean') {
      throw new ApiError(422, 'in_app_enabled must be a boolean');
    }
    updates.in_app_enabled = in_app_enabled;
  }
  if (email_enabled !== undefined) {
    if (typeof email_enabled !== 'boolean') {
      throw new ApiError(422, 'email_enabled must be a boolean');
    }
    updates.email_enabled = email_enabled;
  }
  if (warnings_enabled !== undefined) {
    if (typeof warnings_enabled !== 'boolean') {
      throw new ApiError(422, 'warnings_enabled must be a boolean');
    }
    updates.warnings_enabled = warnings_enabled;
  }

  const settings = await updateAlertSettingsService(req.user.id, updates);
  return new ApiResponse(200, { settings }, 'Alert settings updated successfully').send(res);
});

/**
 * GET /api/v1/alerts/unsubscribe?token=...
 * Public one-click unsubscribe link embedded in compliance summary emails.
 */
export const unsubscribeEmailAlerts = asyncHandler(async (req, res) => {
  const token = String(req.query.token || '').trim();
  if (!token) {
    throw new ApiError(400, 'Missing unsubscribe token');
  }

  await unsubscribeEmailAlertsService(token);

  res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Unsubscribed — HalalifyAI</title>
</head>
<body style="margin:0;padding:32px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f5f3eb;color:#14332a;">
  <div style="max-width:460px;margin:40px auto;background:#ffffff;border:1px solid #e4e1d5;border-radius:14px;padding:28px 24px;text-align:center;">
    <h1 style="font-size:20px;margin:0 0 10px;color:#052a22;">You&apos;re unsubscribed</h1>
    <p style="font-size:14px;line-height:1.55;color:#586960;margin:0;">
      Compliance alert summary emails have been turned off for your HalalifyAI account. You can re-enable them anytime in Settings.
    </p>
  </div>
</body>
</html>`);
});

export default {
  getMyAlerts,
  markAlertRead,
  markAllAlertsRead,
  getAlertSettings,
  updateAlertSettings,
  unsubscribeEmailAlerts,
};
