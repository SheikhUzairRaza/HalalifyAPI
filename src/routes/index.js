import { Router } from 'express';
import { asyncHandler, ApiResponse } from '../utils/index.js';
import authRoutes from './auth.routes.js';
import stockRoutes from './stock.routes.js';
import adminRoutes from './admin.routes.js';
import complianceRoutes from './compliance.routes.js';
import predictionRoutes from './prediction.routes.js';
import watchlistRoutes from './watchlist.routes.js';
import userRoutes from './user.routes.js';
import screeningRoutes from './screening.routes.js';
import alertRoutes from './alert.routes.js';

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
    return new ApiResponse(200, { status: 'OK' }, 'Halalify API is running').send(res);
  })
);

// Mount feature routes
router.use('/auth', authRoutes);
router.use('/stocks', stockRoutes);
router.use('/admin', adminRoutes);
router.use('/compliance', complianceRoutes);
router.use('/predictions', predictionRoutes);
router.use('/watchlist', watchlistRoutes);
router.use('/users', userRoutes);
router.use('/screening', screeningRoutes);
router.use('/alerts', alertRoutes);

export default router;
