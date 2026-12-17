import { Router } from 'express';
import { readAiReport } from '../services/ai-report.service.js';
import { ApiError, ApiResponse, asyncHandler } from '../utils/index.js';

const router = Router();
const unavailable = 'The historical portfolio is temporarily unavailable';
const invalid = 'Use a valid rebalance date in YYYY-MM-DD format';

router.get('/', asyncHandler(async (req, res) => {
  const data = await readAiReport('/fyp/portfolio', { unavailable, invalid });
  return new ApiResponse(200, data, 'Historical portfolio loaded').send(res);
}));

router.get('/rebalances/:date', asyncHandler(async (req, res) => {
  const { date } = req.params;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new ApiError(400, invalid);
  }
  const data = await readAiReport('/fyp/portfolio/rebalances/' + date, {
    unavailable, invalid, notFound: 'No portfolio rebalance on this date',
  });
  return new ApiResponse(200, data, 'Historical rebalance loaded').send(res);
}));

export default router;
