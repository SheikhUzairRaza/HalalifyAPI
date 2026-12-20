import { Router } from 'express';
import {
  refreshStocksMarketData,
  refreshStocksFeatures,
  runCompliance,
  syncVerifiedStocksMarketData,
  getAdminCronStatus,
} from '../controllers/admin.controller.js';
import { protect, requireAdmin } from '../middlewares/auth.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import {
  refreshMarketDataSchema,
  refreshFundamentalsSchema,
  syncVerifiedMarketDataSchema,
  runComplianceSchema,
} from '../validations/admin.validation.js';

const router = Router();

/**
 * @openapi
 * /api/v1/admin/stocks/refresh:
 *   post:
 *     summary: Refresh latest market data for all active stocks
 *     description: Fetches latest bars from Alpaca for all active stocks and upserts them into the market_data table.
 *     tags:
 *       - Admin
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               symbols:
 *                 type: array
 *                 items:
 *                   type: string
 *                 example: ["AAPL", "MSFT"]
 *                 description: Optional list of tickers to refresh (defaults to all active)
 *               force:
 *                 type: boolean
 *                 default: false
 *     responses:
 *       200:
 *         description: Market data refreshed successfully
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/ApiResponse'
 *                 - properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         updated:
 *                           type: integer
 *                           example: 5
 *                         totalStocks:
 *                           type: integer
 *                           example: 5
 *       400:
 *         description: Validation error
 *       401:
 *         description: Unauthorized - missing or invalid access token
 *       403:
 *         description: Forbidden - admin role required
 */
router.post('/stocks/refresh', protect, requireAdmin, validate(refreshMarketDataSchema), refreshStocksMarketData);

/**
 * @openapi
 * /api/v1/admin/features/refresh:
 *   post:
 *     summary: Refresh fundamental financial metrics for all active stocks
 *     description: Iterates through active stocks, calls Finnhub metric endpoint for each ticker, captures the metric property, and upserts them into the features table.
 *     tags:
 *       - Admin
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               symbols:
 *                 type: array
 *                 items:
 *                   type: string
 *                 example: ["AAPL", "MSFT"]
 *                 description: Optional list of tickers to refresh (defaults to all active)
 *               force:
 *                 type: boolean
 *                 default: false
 *     responses:
 *       200:
 *         description: Fundamental features refreshed successfully
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/ApiResponse'
 *                 - properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         updated:
 *                           type: integer
 *                           example: 5
 *                         totalStocks:
 *                           type: integer
 *                           example: 5
 *                         data:
 *                           type: array
 *                           items:
 *                             type: object
 *       400:
 *         description: Validation error
 *       401:
 *         description: Unauthorized - missing or invalid access token
 *       403:
 *         description: Forbidden - admin role required
 */
router.post('/features/refresh', protect, requireAdmin, validate(refreshFundamentalsSchema), refreshStocksFeatures);

/**
 * @openapi
 * /api/v1/admin/compliance/run:
 *   post:
 *     summary: Run Shariah compliance screening across all active stocks
 *     description: Evaluates all active stocks against both 'standard' and 'strict' Shariah compliance rules using their latest features row and upserts into compliance_checks.
 *     tags:
 *       - Admin
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Compliance screening completed successfully
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/ApiResponse'
 *                 - properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         evaluated:
 *                           type: integer
 *                           example: 72
 *                         compliant:
 *                           type: integer
 *                           example: 32
 *                         non_compliant:
 *                           type: integer
 *                           example: 40
 *                         insufficient_data:
 *                           type: integer
 *                           example: 0
 *       401:
 *         description: Unauthorized - missing or invalid access token
 *       403:
 *         description: Forbidden - admin role required
 */
router.post('/compliance/run', protect, requireAdmin, validate(runComplianceSchema), runCompliance);

/**
 * @openapi
 * /api/v1/admin/market-data/sync-verified:
 *   post:
 *     summary: Sync verified after-close SIP daily bars for AI prediction universe + SPY
 *     description: Queries Alpaca clock/calendar for completed NYSE sessions, fetches feed=sip & adjustment=all 1Day bars for all approved universe tickers and SPY, verifies completeness, and upserts adjusted_close + verified_at into market_data and spy_bars.
 *     tags:
 *       - Admin
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               sessions:
 *                 type: integer
 *                 minimum: 62
 *                 maximum: 260
 *                 default: 65
 *                 description: Number of latest completed XNYS trading sessions to sync
 *               force:
 *                 type: boolean
 *                 default: false
 *                 description: Re-fetch from Alpaca even if all target sessions are already verified
 *     responses:
 *       200:
 *         description: Verified market data sync completed
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiResponse'
 *       400:
 *         description: Missing universe tickers in stocks table or validation error
 *       401:
 *         description: Unauthorized - missing or invalid access token
 *       403:
 *         description: Forbidden - admin role required
 *       502:
 *         description: Alpaca API communication error
 */
router.post(
  '/market-data/sync-verified',
  protect,
  requireAdmin,
  validate(syncVerifiedMarketDataSchema),
  syncVerifiedStocksMarketData
);

/**
 * @openapi
 * /api/v1/admin/cron/status:
 *   get:
 *     summary: Get status and last run results for server-side cron jobs
 *     description: Returns schedules, timezone, active state, and last run summaries for the daily stock price update and Finnhub features update cron jobs.
 *     tags:
 *       - Admin
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Cron jobs status retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiResponse'
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - admin role required
 */
router.get('/cron/status', protect, requireAdmin, getAdminCronStatus);

export default router;
