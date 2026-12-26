import { Router } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { HalalifyRestClient } from './apiClient.js';
import { createMcpRateLimiter, resolveMcpAuth, } from './auth.js';
import { createMcpOAuthRouter } from './oauth.js';
import { createHalalifyMcpServer } from './tools.js';
function getRequestOrigin(req, configuredBaseUrl) {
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
/**
 * Creates an Express Router hosting:
 * - Streamable HTTP MCP server at `/mcp`
 * - Standard MCP OAuth 2.1 discovery & PKCE login endpoints (`/.well-known/*`, `/oauth/*`)
 */
export function createMcpRouter(options) {
    const router = Router();
    const restClient = options.restClient || new HalalifyRestClient(options.internalApiBaseUrl);
    const authConfig = {
        accessSecret: options.accessSecret,
        freeApiKeys: options.freeApiKeys,
    };
    const rateLimiter = createMcpRateLimiter({
        windowMs: options.rateLimitWindowMs ?? 60_000,
        maxRequests: options.rateLimitMax ?? 60,
    });
    // Mount standard OAuth 2.1 metadata + PKCE routes for Claude & ChatGPT connectors
    router.use(createMcpOAuthRouter({
        restClient,
        publicBaseUrl: options.publicBaseUrl,
    }));
    // Streamable HTTP MCP endpoint at /mcp (stateless per-request transport)
    router.post('/mcp', async (req, res) => {
        const auth = resolveMcpAuth(req, authConfig);
        if (!auth) {
            const origin = getRequestOrigin(req, options.publicBaseUrl);
            res.setHeader('WWW-Authenticate', `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`);
            res.status(401).json({
                jsonrpc: '2.0',
                error: {
                    code: -32001,
                    message: 'Authentication required. Provide a free API key (x-api-key header) for public stock tools, or sign in via OAuth for watchlist & alerts.',
                },
                id: null,
            });
            return;
        }
        const limitCheck = rateLimiter.check(auth.keyHash, res);
        if (!limitCheck.allowed) {
            res.status(429).json({
                jsonrpc: '2.0',
                error: {
                    code: -32029,
                    message: `Rate limit exceeded. Try again in ${limitCheck.retryAfterSeconds} seconds.`,
                },
                id: null,
            });
            return;
        }
        const server = createHalalifyMcpServer({ restClient, auth });
        const transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: undefined, // Stateless Streamable HTTP
        });
        res.on('close', () => {
            void transport.close();
            void server.close();
        });
        try {
            await server.connect(transport);
            await transport.handleRequest(req, res, req.body);
        }
        catch (err) {
            console.error('[MCP] Streamable HTTP request error:', err instanceof Error ? err.message : err);
            if (!res.headersSent) {
                res.status(500).json({
                    jsonrpc: '2.0',
                    error: {
                        code: -32603,
                        message: 'Internal MCP server error',
                    },
                    id: null,
                });
            }
        }
    });
    // Stateless Streamable HTTP servers explicitly return 405 for GET/DELETE SSE session endpoints
    router.get('/mcp', (_req, res) => {
        res.status(405).setHeader('Allow', 'POST').json({
            jsonrpc: '2.0',
            error: {
                code: -32000,
                message: 'Method not allowed. Use POST /mcp for Streamable HTTP MCP requests.',
            },
            id: null,
        });
    });
    router.delete('/mcp', (_req, res) => {
        res.status(405).setHeader('Allow', 'POST').json({
            jsonrpc: '2.0',
            error: {
                code: -32000,
                message: 'Method not allowed on stateless MCP server.',
            },
            id: null,
        });
    });
    return router;
}
export { HalalifyRestClient } from './apiClient.js';
export { createHalalifyMcpServer, MCP_DISCLAIMER, EXPERIMENTAL_MODEL_LABEL } from './tools.js';
export { resolveMcpAuth, createMcpRateLimiter, hashIdentifier } from './auth.js';
