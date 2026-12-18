import { Router } from 'express';
import { asyncHandler, ApiError, ApiResponse } from '../utils/index.js';
import authRoutes from './auth.routes.js';
import stockRoutes from './stock.routes.js';
import adminRoutes from './admin.routes.js';
import portfolioRoutes from './portfolio.routes.js';
import { readAiReport } from '../services/ai-report.service.js';
import { protect } from '../middlewares/auth.middleware.js';

const router = Router();

/**
 * @openapi
 * /api/v1/health:
 *   get:
 *     summary: API Health Check
 *     tags:
 *       - System
 *     responses:
 *       200:
 *         description: API is running and operational
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/ApiResponse'
 *                 - properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         status:
 *                           type: string
 *                           example: OK
 */
router.get(
  '/health',
  asyncHandler(async (req, res) => {
    return new ApiResponse(200, { status: 'OK' }, 'Halalfy API is running').send(res);
  })
);

// Mount feature routes
router.use('/auth', authRoutes);
router.use('/stocks', stockRoutes);
router.use('/admin', adminRoutes);
router.use('/portfolio', portfolioRoutes);

router.get('/screening', asyncHandler(async (req, res) => {
  const data = await readAiReport('/fyp/screening', {
    unavailable: 'The published Shariah screening is temporarily unavailable',
  });
  return new ApiResponse(200, data, 'Published Shariah screening loaded').send(res);
}));

router.get('/screening/akinda/:ticker', protect, asyncHandler(async (req, res) => {
  const ticker = req.params.ticker.toUpperCase();
  if (!/^[A-Z]{1,5}$/.test(ticker)) {
    throw new ApiError(400, 'Enter a valid stock ticker');
  }
  const data = await readAiReport('/fyp/screening/akinda/' + ticker, {
    unavailable: 'Akinda screening is temporarily unavailable',
    notFound: 'Stock is outside the screening universe',
  });
  return new ApiResponse(200, data, 'Akinda screening loaded').send(res);
}));

export default router;
