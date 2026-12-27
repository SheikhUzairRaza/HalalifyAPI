import { Router } from 'express';
import { z } from 'zod';
import { getScreeningResults } from '../controllers/screening.controller.js';
import { protect } from '../middlewares/auth.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { isValidCalendarDate } from '../services/screening.service.js';

const router = Router();

export const screeningQuerySchema = z.object({
  as_of: z
    .string()
    .trim()
    .refine(isValidCalendarDate, {
      message: 'as_of must be a valid calendar date in YYYY-MM-DD format',
    })
    .optional(),
});

/**
 * @openapi
 * /api/v1/screening:
 *   get:
 *     summary: Get Shariah screening verdicts (Halal Terminal FTSE) for the registered universe
 *     description: >
 *       Proxies one authenticated server-side request to HalalifyAI's cached Halal Terminal FTSE
 *       snapshot, enriches each company row with HalalifyAPI catalog metadata (stock_id, sector,
 *       display name) in one lookup, and returns Cache-Control: no-store.
 *     tags:
 *       - Shariah Screening
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: as_of
 *         required: false
 *         schema:
 *           type: string
 *           format: date
 *           example: '2026-12-15'
 *         description: Optional calendar date (YYYY-MM-DD) used to select the release snapshot. Defaults to current UTC date.
 *     responses:
 *       200:
 *         description: Screening results retrieved successfully (including older_release or unavailable states)
 *         headers:
 *           Cache-Control:
 *             schema:
 *               type: string
 *               example: no-store
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/ApiResponse'
 *       400:
 *         description: Invalid as_of calendar date query parameter
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 *       401:
 *         description: Unauthorized - missing or invalid access token
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 *       503:
 *         description: Screening service is temporarily unavailable
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 */
router.get('/public', validate(screeningQuerySchema, 'query'), getScreeningResults);
router.get('/', protect, validate(screeningQuerySchema, 'query'), getScreeningResults);

export default router;
