import { asyncHandler, ApiResponse } from '../utils/index.js';
import {
  getUserWatchlist,
  addToWatchlist,
  removeFromWatchlist,
} from '../services/watchlist.service.js';

/**
 * @desc    Get the authenticated user's saved watchlist
 * @route   GET /api/v1/watchlist
 * @access  Private (Authenticated)
 */
export const getWatchlist = asyncHandler(async (req, res) => {
  const result = await getUserWatchlist(req.user.id);
  return new ApiResponse(200, result, 'Watchlist retrieved successfully').send(res);
});

/**
 * @desc    Add a stock to the authenticated user's watchlist
 * @route   POST /api/v1/watchlist
 * @access  Private (Authenticated)
 */
export const addWatchlistItem = asyncHandler(async (req, res) => {
  const stockId = req.body?.stock_id ?? req.body?.stockId;
  const { item, created } = await addToWatchlist(req.user.id, stockId);
  return new ApiResponse(
    created ? 201 : 200,
    { item, already_saved: !created },
    created ? 'Stock added to watchlist' : 'Stock is already in watchlist'
  ).send(res);
});

/**
 * @desc    Remove a stock from the authenticated user's watchlist
 * @route   DELETE /api/v1/watchlist/:stockId
 * @access  Private (Authenticated)
 */
export const removeWatchlistItem = asyncHandler(async (req, res) => {
  const result = await removeFromWatchlist(req.user.id, req.params.stockId);
  return new ApiResponse(200, result, 'Stock removed from watchlist').send(res);
});

export default {
  getWatchlist,
  addWatchlistItem,
  removeWatchlistItem,
};
