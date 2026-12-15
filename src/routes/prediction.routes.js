import { Router } from 'express';
import { getLatestPredictions } from '../controllers/prediction.controller.js';
import { protect } from '../middlewares/auth.middleware.js';

const router = Router();

/**
 * @openapi
 * /api/v1/predictions/latest:
 *   get:
 *     summary: Get latest AI market predictions for the approved stock universe
 *     description: Builds the verified 61-session adjusted-close panel and SPY benchmark returns from backend MySQL data, calls HalalifyAI (`market-prediction-v1`), validates the response, and maps each ticker to backend stock metadata.
 *     tags:
 *       - Predictions
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Market predictions retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/ApiResponse'
 *                 - properties:
 *                     data:
 *                       $ref: '#/components/schemas/LatestPredictionsData'
 *       401:
 *         description: Unauthorized - missing or invalid access token
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 *       422:
 *         description: Market prediction input invalid (`PREDICTION_INPUT_INVALID`)
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 *       502:
 *         description: AI contract mismatch or malformed response (`AI_CONTRACT_MISMATCH`, `AI_RESPONSE_INVALID`)
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 *       503:
 *         description: Verified input data, model artifacts, or AI service unavailable (`PREDICTION_INPUT_UNAVAILABLE`, `MODEL_UNAVAILABLE`, `AI_SERVICE_UNAVAILABLE`)
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 */
router.get('/latest', protect, getLatestPredictions);

export default router;
