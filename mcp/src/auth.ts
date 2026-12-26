import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';

export interface McpAuthContext {
  kind: 'oauth_user' | 'free_key';
  /** One-way non-reversible hash for rate limiting & privacy-safe logging (never PII). */
  keyHash: string;
  /** Present ONLY when authenticated as a signed-in HalalifyAI OAuth user. */
  accessToken?: string;
}

export interface McpAuthConfig {
  accessSecret: string;
  freeApiKeys: string[];
}

export function hashIdentifier(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 12);
}

/**
 * Resolves either:
 * 1. A signed-in HalalifyAI OAuth/JWT Bearer token (grants all 7 tools)
 * 2. A valid free API key via `x-api-key`, `Authorization: Bearer <key>`, or `?api_key=<key>` (grants the 5 public tools)
 * Returns null if neither valid credential is supplied.
 */
export function resolveMcpAuth(req: Request, config: McpAuthConfig): McpAuthContext | null {
  const freeKeySet = new Set(config.freeApiKeys.map((k) => k.trim()).filter(Boolean));
  const authHeader = String(req.headers.authorization || '').trim();
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const apiKeyHeader = String(req.headers['x-api-key'] || '').trim();
  const apiKeyQuery = typeof req.query?.api_key === 'string' ? req.query.api_key.trim() : '';

  // 1. Check for a signed-in HalalifyAI JWT Bearer token first
  if (bearerToken && !freeKeySet.has(bearerToken)) {
    try {
      const decoded = jwt.verify(bearerToken, config.accessSecret) as { id?: string };
      if (decoded?.id) {
        return {
          kind: 'oauth_user',
          keyHash: hashIdentifier(`user:${decoded.id}`),
          accessToken: bearerToken,
        };
      }
    } catch {
      return null;
    }
  }

  // 2. Check free API key (header, Bearer, or query param)
  const candidateKey = apiKeyHeader || (freeKeySet.has(bearerToken) ? bearerToken : '') || apiKeyQuery;
  if (candidateKey && freeKeySet.has(candidateKey)) {
    return {
      kind: 'free_key',
      keyHash: hashIdentifier(`key:${candidateKey}`),
    };
  }

  return null;
}

/**
 * Sliding-window per-key rate limiter for MCP requests.
 * Tracks strictly by hashed key (never stores PII).
 */
export function createMcpRateLimiter(options: { windowMs: number; maxRequests: number }) {
  const { windowMs, maxRequests } = options;
  const buckets = new Map<string, number[]>();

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

  return {
    check(keyHash: string, res?: Response): { allowed: boolean; retryAfterSeconds?: number } {
      const now = Date.now();
      const cutoff = now - windowMs;
      const existing = buckets.get(keyHash) || [];
      const recent = existing.filter((t) => t > cutoff);

      if (recent.length >= maxRequests) {
        const retryAfterSeconds = Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000));
        res?.setHeader('Retry-After', String(retryAfterSeconds));
        res?.setHeader('X-RateLimit-Limit', String(maxRequests));
        res?.setHeader('X-RateLimit-Remaining', '0');
        return { allowed: false, retryAfterSeconds };
      }

      recent.push(now);
      buckets.set(keyHash, recent);
      res?.setHeader('X-RateLimit-Limit', String(maxRequests));
      res?.setHeader('X-RateLimit-Remaining', String(Math.max(0, maxRequests - recent.length)));
      return { allowed: true };
    },
    reset() {
      buckets.clear();
    },
  };
}

/**
 * Privacy-safe MCP tool call logger:
 * Logs ONLY tool name, auth kind, hashed key prefix, status, and latency.
 * NEVER logs emails, user IDs, raw keys, tokens, or personal watchlist/portfolio data.
 */
export function logMcpToolCall(entry: {
  tool: string;
  authKind: 'oauth_user' | 'free_key';
  keyHash: string;
  status: 'ok' | 'error' | 'unauthorized';
  durationMs: number;
}): void {
  const payload = {
    event: 'mcp_tool_call',
    tool: entry.tool,
    auth_type: entry.authKind,
    key_hash: entry.keyHash,
    status: entry.status,
    duration_ms: Math.round(entry.durationMs),
    timestamp: new Date().toISOString(),
  };
  console.log(JSON.stringify(payload));
}
