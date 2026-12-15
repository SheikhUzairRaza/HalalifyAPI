import { asyncHandler, ApiResponse } from '../utils/index.js';
import { getLatestMarketPredictions } from '../services/aiPrediction.service.js';

/**
 * @desc    Get latest AI return & risk predictions for the approved stock universe
 * @route   GET /api/v1/predictions/latest
 * @access  Private (Authenticated)
 */
export const getLatestPredictions = asyncHandler(async (req, res) => {
  const result = await getLatestMarketPredictions();
  return new ApiResponse(200, result, 'Market predictions retrieved successfully').send(res);
});

export default {
  getLatestPredictions,
};
