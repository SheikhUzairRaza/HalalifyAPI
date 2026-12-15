import { Router } from 'express';
import { env } from '../config/env.js';
import { ApiError, ApiResponse, asyncHandler } from '../utils/index.js';

const router = Router();

async function getPortfolio(path) {
  let response;
  try {
    const base = env.aiServiceUrl.replace(/\/+$/, '');
    response = await fetch(base + path, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    });
  } catch {
    throw new ApiError(503, 'The historical portfolio is temporarily unavailable');
  }

  if (response.status === 404 && path !== '/fyp/portfolio') {
    throw new ApiError(404, 'No portfolio rebalance on this date');
  }
  if (response.status === 422) {
    throw new ApiError(400, 'Use a valid rebalance date in YYYY-MM-DD format');
  }
  if (!response.ok) {
    throw new ApiError(503, 'The historical portfolio is temporarily unavailable');
  }
  try {
    return await response.json();
  } catch {
    throw new ApiError(502, 'The portfolio service returned an invalid response');
  }
}

router.get('/', asyncHandler(async (req, res) => {
  const data = await getPortfolio('/fyp/portfolio');
  return new ApiResponse(200, data, 'Historical portfolio loaded').send(res);
}));

router.get('/rebalances/:date', asyncHandler(async (req, res) => {
  const { date } = req.params;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new ApiError(400, 'Use a valid rebalance date in YYYY-MM-DD format');
  }
  const data = await getPortfolio('/fyp/portfolio/rebalances/' + date);
  return new ApiResponse(200, data, 'Historical rebalance loaded').send(res);
}));

export default router;
