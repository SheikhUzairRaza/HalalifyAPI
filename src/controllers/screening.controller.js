import { asyncHandler, ApiResponse } from '../utils/index.js';
import { getHalalTerminalScreeningService } from '../services/screening.service.js';

/**
 * @desc    Get dated Halal Terminal FTSE Shariah screening results enriched with stock catalog metadata
 * @route   GET /api/v1/screening
 * @access  Private (Authenticated)
 */
export const getScreeningResults = asyncHandler(async (req, res) => {
  const asOf = req.query?.as_of || undefined;
  const data = await getHalalTerminalScreeningService({ asOf });

  res.setHeader('Cache-Control', 'no-store');
  return new ApiResponse(200, data, 'Screening results retrieved successfully').send(res);
});

export default {
  getScreeningResults,
};
