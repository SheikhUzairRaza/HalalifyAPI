import { Router } from 'express';
import {
  getWatchlist,
  addWatchlistItem,
  removeWatchlistItem,
} from '../controllers/watchlist.controller.js';
import { protect } from '../middlewares/auth.middleware.js';

const router = Router();

/**
 * @openapi
 * /api/v1/watchlist:
 *   get:
 *     summary: Get the authenticated user's saved watchlist
 *     tags:
 *       - Watchlist
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Watchlist retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/ApiResponse'
 *                 - properties:
 *                     data:
 *                       $ref: '#/components/schemas/WatchlistData'
 *       401:
 *         description: Unauthorized
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiError'
 *   post:
 *     summary: Save a stock to the authenticated user's watchlist
 *     tags:
 *       - Watchlist
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - stock_id
 *             properties:
 *               stock_id:
 *                 type: string
 *                 format: uuid
 *                 example: f47ac10b-58cc-4372-a567-0e02b2c3d479
 *     responses:
 *       201:
 *         description: Stock added to watchlist
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/ApiResponse'
 *                 - properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         item:
 *                           $ref: '#/components/schemas/WatchlistItem'
 *                         already_saved:
 *                           type: boolean
 *       200:
 *         description: Stock was already saved in watchlist
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: Stock not found
 *       422:
 *         description: Invalid stock_id UUID
 */
router.get('/', protect, getWatchlist);
router.post('/', protect, addWatchlistItem);

/**
 * @openapi
 * /api/v1/watchlist/{stockId}:
 *   delete:
 *     summary: Remove a stock from the authenticated user's watchlist
 *     tags:
 *       - Watchlist
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: stockId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Stock UUID to remove from watchlist
 *     responses:
 *       200:
 *         description: Stock removed from watchlist
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/ApiResponse'
 *                 - properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         stock_id:
 *                           type: string
 *                           format: uuid
 *                         removed:
 *                           type: boolean
 *       401:
 *         description: Unauthorized
 *       422:
 *         description: Invalid stockId UUID
 */
router.delete('/:stockId', protect, removeWatchlistItem);

export default router;
