import { ApiError } from '../utils/index.js';

/**
 * Lightweight per-user sliding-window rate limiter middleware.
 * Keys by authenticated `req.user.id` (falling back to IP if unauthenticated).
 *
 * @param {{
 *   windowMs?: number,
 *   maxRequests?: number,
 *   keyPrefix?: string,
 *   message?: string,
 * }} options
 */
export const createUserRateLimiter = ({
  windowMs = 15 * 60 * 1000,
  maxRequests = 10,
  keyPrefix = 'rl',
  message = 'Too many requests. Please wait a bit before trying again.',
} = {}) => {
  const buckets = new Map();

  // Periodically prune expired entries so memory never grows unbounded
  const pruneTimer = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, timestamps] of buckets.entries()) {
      const fresh = timestamps.filter((t) => t > cutoff);
      if (fresh.length) {
        buckets.set(key, fresh);
      } else {
        buckets.delete(key);
      }
    }
  }, Math.max(60_000, Math.min(windowMs, 10 * 60 * 1000)));
  pruneTimer.unref?.();

  const middleware = (req, res, next) => {
    const identity = req.user?.id || req.ip || 'anonymous';
    const bucketKey = `${keyPrefix}:${identity}`;
    const now = Date.now();
    const cutoff = now - windowMs;

    const existing = buckets.get(bucketKey) || [];
    const recent = existing.filter((ts) => ts > cutoff);

    if (recent.length >= maxRequests) {
      const oldest = recent[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      return next(
        new ApiError(
          429,
          message,
          [{ retry_after_seconds: retryAfterSeconds }],
          'RATE_LIMIT_EXCEEDED'
        )
      );
    }

    recent.push(now);
    buckets.set(bucketKey, recent);
    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, maxRequests - recent.length)));
    return next();
  };

  middleware.reset = () => buckets.clear();
  return middleware;
};

export default createUserRateLimiter;
