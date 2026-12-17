import { env } from '../config/env.js';
import { ApiError } from '../utils/index.js';

export async function readAiReport(path, { unavailable, notFound, invalid }) {
  let response;
  try {
    const base = env.aiServiceUrl.replace(/\/+$/, '');
    response = await fetch(base + path, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    });
  } catch {
    throw new ApiError(503, unavailable);
  }

  if (response.status === 404 && notFound) {
    throw new ApiError(404, notFound);
  }
  if (response.status === 422 && invalid) {
    throw new ApiError(400, invalid);
  }
  if (!response.ok) {
    throw new ApiError(503, unavailable);
  }
  try {
    return await response.json();
  } catch {
    throw new ApiError(502, 'The AI service returned an invalid response');
  }
}
