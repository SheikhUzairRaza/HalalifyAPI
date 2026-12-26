import { Router } from 'express';
import {
  getAlertSettings,
  getMyAlerts,
  markAlertRead,
  markAllAlertsRead,
  unsubscribeEmailAlerts,
  updateAlertSettings,
} from '../controllers/alert.controller.js';
import { protect } from '../middlewares/auth.middleware.js';

const router = Router();

/**
 * @openapi
 * /api/v1/alerts/unsubscribe:
 *   get:
 *     summary: One-click unsubscribe from compliance alert summary emails
 *     tags:
 *       - Compliance Alerts
 *     parameters:
 *       - in: query
 *         name: token
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Unsubscribed successfully
 *       400:
 *         description: Invalid or expired token
 */
router.get('/unsubscribe', unsubscribeEmailAlerts);

/**
 * @openapi
 * /api/v1/alerts:
 *   get:
 *     summary: List authenticated user's compliance alerts (newest first) with unread count
 *     tags:
 *       - Compliance Alerts
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Alerts retrieved successfully
 */
router.get('/', protect, getMyAlerts);

/**
 * @openapi
 * /api/v1/alerts/settings:
 *   get:
 *     summary: Get authenticated user's compliance alert settings
 *     tags:
 *       - Compliance Alerts
 *     security:
 *       - bearerAuth: []
 */
router.get('/settings', protect, getAlertSettings);

/**
 * @openapi
 * /api/v1/alerts/settings:
 *   patch:
 *     summary: Update authenticated user's compliance alert settings
 *     tags:
 *       - Compliance Alerts
 *     security:
 *       - bearerAuth: []
 */
router.patch('/settings', protect, updateAlertSettings);

/**
 * @openapi
 * /api/v1/alerts/read-all:
 *   patch:
 *     summary: Mark all unread compliance alerts as read
 *     tags:
 *       - Compliance Alerts
 *     security:
 *       - bearerAuth: []
 */
router.patch('/read-all', protect, markAllAlertsRead);

/**
 * @openapi
 * /api/v1/alerts/{id}/read:
 *   patch:
 *     summary: Mark a single compliance alert as read (or unread for undo)
 *     tags:
 *       - Compliance Alerts
 *     security:
 *       - bearerAuth: []
 */
router.patch('/:id/read', protect, markAlertRead);

export default router;
