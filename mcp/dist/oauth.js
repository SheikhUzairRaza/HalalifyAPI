import crypto from 'node:crypto';
import { Router } from 'express';
const CODE_TTL_MS = 5 * 60 * 1000;
function escapeHtml(raw) {
    return String(raw || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
function getOrigin(req, configuredBaseUrl) {
    if (configuredBaseUrl)
        return configuredBaseUrl.replace(/\/+$/, '');
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http')
        .split(',')[0]
        .trim();
    const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'localhost:5000')
        .split(',')[0]
        .trim();
    return `${proto}://${host}`;
}
function verifyPkceS256(codeVerifier, expectedChallenge) {
    const hash = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
    const a = Buffer.from(hash);
    const b = Buffer.from(expectedChallenge);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}
/**
 * Standard MCP OAuth 2.1 + PKCE + Dynamic Client Registration router
 * so Claude Custom Connectors and ChatGPT can authenticate users to their HalalifyAI account.
 */
export function createMcpOAuthRouter(options) {
    const router = Router();
    const clients = new Map();
    const authCodes = new Map();
    const pruneTimer = setInterval(() => {
        const now = Date.now();
        for (const [code, entry] of authCodes.entries()) {
            if (entry.expires_at <= now)
                authCodes.delete(code);
        }
    }, 60_000);
    pruneTimer.unref?.();
    // RFC 9728 Protected Resource Metadata (for /mcp)
    const sendProtectedResourceMeta = (req, res) => {
        const origin = getOrigin(req, options.publicBaseUrl);
        res.json({
            resource: `${origin}/mcp`,
            authorization_servers: [origin],
            scopes_supported: ['read:stocks', 'read:watchlist', 'read:alerts'],
            bearer_methods_supported: ['header'],
        });
    };
    router.get('/.well-known/oauth-protected-resource', sendProtectedResourceMeta);
    router.get('/.well-known/oauth-protected-resource/mcp', sendProtectedResourceMeta);
    // RFC 8414 Authorization Server Metadata
    router.get('/.well-known/oauth-authorization-server', (req, res) => {
        const origin = getOrigin(req, options.publicBaseUrl);
        res.json({
            issuer: origin,
            authorization_endpoint: `${origin}/oauth/authorize`,
            token_endpoint: `${origin}/oauth/token`,
            registration_endpoint: `${origin}/oauth/register`,
            response_types_supported: ['code'],
            grant_types_supported: ['authorization_code', 'refresh_token'],
            token_endpoint_auth_methods_supported: ['none'],
            code_challenge_methods_supported: ['S256'],
            scopes_supported: ['read:stocks', 'read:watchlist', 'read:alerts'],
        });
    });
    // RFC 7591 Dynamic Client Registration (used by Claude & ChatGPT)
    router.post('/oauth/register', (req, res) => {
        const redirectUris = Array.isArray(req.body?.redirect_uris)
            ? req.body.redirect_uris.filter((u) => typeof u === 'string' && u.trim().length > 0)
            : [];
        if (!redirectUris.length) {
            res.status(400).json({
                error: 'invalid_client_metadata',
                error_description: 'At least one redirect_uri is required.',
            });
            return;
        }
        const clientId = `mcp_${crypto.randomBytes(16).toString('hex')}`;
        const clientName = typeof req.body?.client_name === 'string' && req.body.client_name.trim()
            ? req.body.client_name.trim().slice(0, 80)
            : 'AI Assistant';
        const record = {
            client_id: clientId,
            client_name: clientName,
            redirect_uris: redirectUris,
            created_at: Math.floor(Date.now() / 1000),
        };
        clients.set(clientId, record);
        res.status(201).json({
            client_id: record.client_id,
            client_name: record.client_name,
            redirect_uris: record.redirect_uris,
            grant_types: ['authorization_code', 'refresh_token'],
            response_types: ['code'],
            token_endpoint_auth_method: 'none',
        });
    });
    const renderAuthorizePage = (res, params) => {
        res
            .status(params.error ? 401 : 200)
            .setHeader('Content-Type', 'text/html; charset=utf-8')
            .send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Connect HalalifyAI</title>
  <style>
    body{margin:0;padding:28px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f5f3eb;color:#13362b}
    .card{max-width:420px;margin:28px auto;background:#fffefa;border:1px solid #e2dfd3;border-radius:16px;padding:28px 24px;box-shadow:0 12px 32px rgba(5,42,34,.09)}
    h1{font-family:Georgia,serif;font-size:22px;margin:0 0 6px;color:#052a22}
    p{font-size:13.5px;line-height:1.5;color:#586960;margin:0 0 18px}
    label{display:block;font-size:12.5px;font-weight:600;margin:12px 0 5px;color:#183b31}
    input{width:100%;box-sizing:border-box;min-height:44px;padding:0 12px;border:1px solid #d4d9cf;border-radius:9px;font-size:15px;background:#fbfaf6}
    input:focus{outline:none;border-color:#0b5440;background:#fff;box-shadow:inset 0 0 0 1px #0b5440}
    button{width:100%;margin-top:18px;min-height:46px;border:0;border-radius:10px;background:#074f3b;color:#fff;font-size:14.5px;font-weight:600;cursor:pointer}
    button:hover{background:#0b6148}
    .err{background:#fdf0ee;color:#9e2d22;border:1px solid #efc9c3;border-radius:8px;padding:10px 12px;font-size:13px;margin-bottom:12px}
    .note{font-size:11.5px;color:#6c7b73;margin-top:14px;text-align:center}
  </style>
</head>
<body>
  <div class="card">
    <h1>Sign in to HalalifyAI</h1>
    <p><strong>${escapeHtml(params.client_name)}</strong> is requesting <strong>read-only</strong> access to check stocks, view your watchlist, and read your compliance alerts.</p>
    ${params.error ? `<div class="err">${escapeHtml(params.error)}</div>` : ''}
    <form method="POST" action="/oauth/authorize">
      <input type="hidden" name="client_id" value="${escapeHtml(params.client_id)}" />
      <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirect_uri)}" />
      <input type="hidden" name="state" value="${escapeHtml(params.state)}" />
      <input type="hidden" name="code_challenge" value="${escapeHtml(params.code_challenge)}" />
      <input type="hidden" name="code_challenge_method" value="${escapeHtml(params.code_challenge_method)}" />
      <label for="email">Email</label>
      <input id="email" name="email" type="email" required autocomplete="email" />
      <label for="password">Password</label>
      <input id="password" name="password" type="password" required autocomplete="current-password" />
      <button type="submit">Sign in &amp; Allow read-only access</button>
    </form>
    <p class="note">Read-only access only. No trades or account changes can be made. Not financial or religious advice.</p>
  </div>
</body>
</html>`);
    };
    // GET /oauth/authorize — render login & consent screen
    router.get('/oauth/authorize', (req, res) => {
        const clientId = String(req.query.client_id || '').trim();
        const redirectUri = String(req.query.redirect_uri || '').trim();
        const state = String(req.query.state || '').trim();
        const codeChallenge = String(req.query.code_challenge || '').trim();
        const codeChallengeMethod = String(req.query.code_challenge_method || 'S256').trim();
        if (!clientId || !redirectUri || !codeChallenge || codeChallengeMethod !== 'S256') {
            res.status(400).json({
                error: 'invalid_request',
                error_description: 'client_id, redirect_uri, and S256 code_challenge are required.',
            });
            return;
        }
        const client = clients.get(clientId);
        if (client && !client.redirect_uris.includes(redirectUri)) {
            res.status(400).json({
                error: 'invalid_request',
                error_description: 'redirect_uri does not match registered client.',
            });
            return;
        }
        renderAuthorizePage(res, {
            client_id: clientId,
            redirect_uri: redirectUri,
            state,
            code_challenge: codeChallenge,
            code_challenge_method: codeChallengeMethod,
            client_name: client?.client_name || 'AI Assistant',
        });
    });
    // POST /oauth/authorize — authenticate user against HalalifyAI REST API & issue PKCE code
    router.post('/oauth/authorize', async (req, res) => {
        const clientId = String(req.body?.client_id || '').trim();
        const redirectUri = String(req.body?.redirect_uri || '').trim();
        const state = String(req.body?.state || '').trim();
        const codeChallenge = String(req.body?.code_challenge || '').trim();
        const codeChallengeMethod = String(req.body?.code_challenge_method || 'S256').trim();
        const email = String(req.body?.email || '').trim();
        const password = String(req.body?.password || '');
        const client = clients.get(clientId);
        const clientName = client?.client_name || 'AI Assistant';
        if (!clientId || !redirectUri || !codeChallenge) {
            res.status(400).json({ error: 'invalid_request' });
            return;
        }
        try {
            const loginData = await options.restClient.login(email, password);
            if (!loginData?.accessToken || !loginData?.refreshToken) {
                throw new Error('Invalid login response');
            }
            const code = crypto.randomBytes(24).toString('base64url');
            authCodes.set(code, {
                code,
                client_id: clientId,
                redirect_uri: redirectUri,
                code_challenge: codeChallenge,
                code_challenge_method: codeChallengeMethod,
                access_token: loginData.accessToken,
                refresh_token: loginData.refreshToken,
                expires_at: Date.now() + CODE_TTL_MS,
            });
            const target = new URL(redirectUri);
            target.searchParams.set('code', code);
            if (state)
                target.searchParams.set('state', state);
            res.redirect(302, target.toString());
        }
        catch {
            renderAuthorizePage(res, {
                client_id: clientId,
                redirect_uri: redirectUri,
                state,
                code_challenge: codeChallenge,
                code_challenge_method: codeChallengeMethod,
                client_name: clientName,
                error: 'Incorrect email or password. Please try again.',
            });
        }
    });
    // POST /oauth/token — exchange PKCE code or refresh_token for HalalifyAI Bearer token
    router.post('/oauth/token', async (req, res) => {
        const grantType = String(req.body?.grant_type || '').trim();
        if (grantType === 'authorization_code') {
            const code = String(req.body?.code || '').trim();
            const codeVerifier = String(req.body?.code_verifier || '').trim();
            const redirectUri = String(req.body?.redirect_uri || '').trim();
            const clientId = String(req.body?.client_id || '').trim();
            const pending = authCodes.get(code);
            if (!pending || pending.expires_at <= Date.now()) {
                authCodes.delete(code);
                res.status(400).json({ error: 'invalid_grant', error_description: 'Code is invalid or expired.' });
                return;
            }
            authCodes.delete(code); // Single-use authorization code
            if ((clientId && pending.client_id !== clientId) ||
                (redirectUri && pending.redirect_uri !== redirectUri) ||
                !codeVerifier ||
                !verifyPkceS256(codeVerifier, pending.code_challenge)) {
                res.status(400).json({ error: 'invalid_grant', error_description: 'PKCE verification failed.' });
                return;
            }
            res.json({
                access_token: pending.access_token,
                refresh_token: pending.refresh_token,
                token_type: 'Bearer',
                expires_in: 900,
                scope: 'read:stocks read:watchlist read:alerts',
            });
            return;
        }
        if (grantType === 'refresh_token') {
            const refreshToken = String(req.body?.refresh_token || '').trim();
            if (!refreshToken) {
                res.status(400).json({ error: 'invalid_request', error_description: 'refresh_token is required.' });
                return;
            }
            try {
                const refreshed = await options.restClient.refreshToken(refreshToken);
                res.json({
                    access_token: refreshed.accessToken,
                    refresh_token: refreshed.refreshToken,
                    token_type: 'Bearer',
                    expires_in: 900,
                    scope: 'read:stocks read:watchlist read:alerts',
                });
            }
            catch {
                res.status(400).json({ error: 'invalid_grant', error_description: 'Refresh token is invalid or expired.' });
            }
            return;
        }
        res.status(400).json({ error: 'unsupported_grant_type' });
    });
    return router;
}
