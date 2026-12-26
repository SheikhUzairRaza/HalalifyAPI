import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import {
  createMcpRouter,
  EXPERIMENTAL_MODEL_LABEL,
  MCP_DISCLAIMER,
} from '../mcp/dist/server.js';

const TEST_SECRET = 'mcp_test_jwt_secret';
const FREE_KEY = 'halalify_free_v1';

function createFakeRestClient() {
  const catalog = [
    {
      id: 'stock-aapl',
      ticker: 'AAPL',
      name: 'Apple Inc.',
      sector: 'Technology',
      exchange: 'NASDAQ',
      latest_price: { date: '2026-12-24', close: 337.76 },
      compliance: {
        is_compliant: true,
        status: 'compliant',
        sector_pass: true,
        debt_pass: true,
        reason: 'Compliant',
        verdict_sentence: 'Passed all active standard checks.',
        debt_to_assets_used: 0.198,
        debt_limit: 0.33,
        sector_used: 'Technology',
        financial_data_date: '2026-12-15',
        checked_at: '2026-12-26T10:00:00.000Z',
        checks: [
          { key: 'business_activity', name: 'Business activity & sector', status: 'pass', passed: true, value: 'Technology', limit: 'Must be a permitted business', unit: 'sector' },
          { key: 'debt_to_assets', name: 'Debt to total assets', status: 'pass', passed: true, value: 0.198, limit: 0.33, unit: 'ratio' },
        ],
      },
    },
    {
      id: 'stock-jpm',
      ticker: 'JPM',
      name: 'JPMorgan Chase & Co.',
      sector: 'Banking',
      exchange: 'NYSE',
      latest_price: { date: '2026-12-24', close: 238.9 },
      compliance: {
        is_compliant: false,
        status: 'non_compliant',
        sector_pass: false,
        debt_pass: false,
        reason: 'Non-compliant: Prohibited sector (Banking).',
        verdict_sentence: 'Did not pass because Banking is not permitted.',
        debt_to_assets_used: 0.64,
        debt_limit: 0.33,
        sector_used: 'Banking',
        financial_data_date: '2026-12-15',
        checked_at: '2026-12-26T10:00:00.000Z',
        checks: [
          { key: 'business_activity', name: 'Business activity & sector', status: 'fail', passed: false, value: 'Banking', limit: 'Must be a permitted business', unit: 'sector' },
          { key: 'debt_to_assets', name: 'Debt to total assets', status: 'fail', passed: false, value: 0.64, limit: 0.33, unit: 'ratio' },
        ],
      },
    },
    {
      id: 'stock-nodata',
      ticker: 'NODT',
      name: 'NoData Corp.',
      sector: 'Technology',
      exchange: 'NASDAQ',
      latest_price: { date: '2026-12-24', close: 50.0 },
      compliance: {
        is_compliant: false,
        status: 'insufficient_data',
        sector_pass: true,
        debt_pass: false,
        reason: 'Insufficient data',
        verdict_sentence: 'Missing debt to total assets data.',
        debt_to_assets_used: null,
        debt_limit: 0.33,
        sector_used: 'Technology',
        financial_data_date: null,
        checked_at: '2026-12-26T10:00:00.000Z',
        checks: [
          { key: 'business_activity', name: 'Business activity & sector', status: 'pass', passed: true, value: 'Technology', limit: 'Must be a permitted business', unit: 'sector' },
          { key: 'debt_to_assets', name: 'Debt to total assets', status: 'insufficient_data', passed: false, value: null, limit: 0.33, unit: 'ratio' },
        ],
      },
    },
  ];

  return {
    async searchStocks(query) {
      const q = query.trim().toLowerCase();
      return catalog.filter(
        (s) => s.ticker.toLowerCase().includes(q) || s.name.toLowerCase().includes(q)
      );
    },
    async listAllStocks() {
      return catalog;
    },
    async findStockByTicker(ticker) {
      return catalog.find((s) => s.ticker === ticker.trim().toUpperCase()) || null;
    },
    async getStockCompliance(stockId, mode = 'standard') {
      const found = catalog.find((s) => s.id === stockId);
      return {
        stock_id: stockId,
        ticker: found?.ticker,
        name: found?.name,
        strictness_mode: mode,
        financial_data_date: found?.compliance?.financial_data_date || null,
        compliance: found?.compliance || null,
      };
    },
    async getLatestPredictions() {
      return {
        as_of_session: '2026-12-24',
        horizon_trading_sessions: 20,
        validation_label: 'Experimental model',
        predictions: [
          {
            stock_id: 'stock-aapl',
            ticker: 'AAPL',
            name: 'Apple Inc.',
            sector: 'Technology',
            return_class: 'Higher',
            return_rank: 5,
            risk_class: 'Medium',
          },
        ],
      };
    },
    async getMyWatchlist() {
      return {
        count: 1,
        stock_ids: ['stock-aapl'],
        items: [{ id: 'w1', stock_id: 'stock-aapl', created_at: '2026-12-20', stock: catalog[0] }],
      };
    },
    async getComplianceAlerts() {
      return {
        unread_count: 1,
        has_watchlist: true,
        alerts: [
          {
            id: 'a1',
            is_read: false,
            created_at: '2026-12-25T10:00:00.000Z',
            stock: { id: 'stock-aapl', ticker: 'AAPL', name: 'Apple Inc.', short_name: 'Apple' },
            change: {
              change_type: 'close_to_limit',
              severity: 'warning',
              headline: 'Apple is close to the debt limit',
              detail_text: 'Debt rose from 20% to 23.5% (limit 25%)',
              factual_summary: 'Debt is within 2 percentage points of the 25% limit.',
              financial_data_date: '2026-12-15',
              detected_at: '2026-12-25T10:00:00.000Z',
            },
          },
        ],
      };
    },
  };
}

async function startTestServer(rateLimitMax = 60) {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(
    createMcpRouter({
      internalApiBaseUrl: 'http://127.0.0.1:9999/api/v1',
      accessSecret: TEST_SECRET,
      freeApiKeys: [FREE_KEY],
      rateLimitWindowMs: 60_000,
      rateLimitMax,
      restClient: createFakeRestClient(),
    })
  );

  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function mcpRpc(baseUrl, body, headers = {}) {
  const res = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  // Streamable HTTP may return SSE ("event: message\ndata: {...}") or plain JSON
  let json = null;
  const dataLine = text.split('\n').find((line) => line.startsWith('data: '));
  if (dataLine) {
    json = JSON.parse(dataLine.slice(6));
  } else if (text.trim().startsWith('{')) {
    json = JSON.parse(text);
  }
  return { status: res.status, headers: res.headers, json, raw: text };
}

test('HalalifyAI MCP Server end-to-end Streamable HTTP, auth, OAuth discovery, and all 7 tools', async () => {
  const { server, baseUrl } = await startTestServer(60);
  try {
    // 1. Unauthenticated /mcp returns 401 + RFC 9728 WWW-Authenticate header
    const unauth = await mcpRpc(baseUrl, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    assert.equal(unauth.status, 401);
    assert.match(unauth.headers.get('www-authenticate') || '', /oauth-protected-resource/);

    // 2. OAuth discovery & Dynamic Client Registration work
    const prm = await (await fetch(`${baseUrl}/.well-known/oauth-protected-resource`)).json();
    assert.equal(prm.resource, `${baseUrl}/mcp`);

    const asm = await (await fetch(`${baseUrl}/.well-known/oauth-authorization-server`)).json();
    assert.equal(asm.registration_endpoint, `${baseUrl}/oauth/register`);

    const regRes = await fetch(`${baseUrl}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Claude Test',
        redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      }),
    });
    assert.equal(regRes.status, 201);
    const regBody = await regRes.json();
    assert.ok(regBody.client_id.startsWith('mcp_'));

    // 3. tools/list returns all 7 read-only tools with free key
    const listRes = await mcpRpc(
      baseUrl,
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { 'x-api-key': FREE_KEY }
    );
    assert.equal(listRes.status, 200);
    const tools = listRes.json.result.tools;
    const toolNames = tools.map((t) => t.name).sort();
    assert.deepEqual(toolNames, [
      'check_portfolio',
      'check_stock',
      'get_compliance_alerts',
      'get_forecast',
      'get_my_watchlist',
      'list_compliant_stocks',
      'search_stocks',
    ]);
    for (const tool of tools) {
      assert.equal(tool.annotations?.readOnlyHint, true);
    }

    // 4. check_stock (compliant) includes values, limits, data_date, checks_used, disclaimer, NEVER "AAOIFI compliant"
    const aaplRes = await mcpRpc(
      baseUrl,
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'check_stock', arguments: { ticker: 'AAPL' } } },
      { 'x-api-key': FREE_KEY }
    );
    const aaplData = JSON.parse(aaplRes.json.result.content[0].text);
    assert.equal(aaplData.verdict, 'Compliant');
    assert.equal(aaplData.data_date, '2026-12-15');
    assert.equal(aaplData.disclaimer, MCP_DISCLAIMER);
    assert.ok(Array.isArray(aaplData.checks_used) && aaplData.checks_used.length > 0);
    assert.equal(aaplRes.raw.toLowerCase().includes('aaoifi compliant'), false);

    // 5. check_stock (missing data) returns "Insufficient data"
    const nodataRes = await mcpRpc(
      baseUrl,
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'check_stock', arguments: { ticker: 'NODT' } } },
      { 'x-api-key': FREE_KEY }
    );
    const nodata = JSON.parse(nodataRes.json.result.content[0].text);
    assert.equal(nodata.verdict, 'Insufficient data');

    // 6. get_forecast is ALWAYS labelled "Experimental model"
    const forecastRes = await mcpRpc(
      baseUrl,
      { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_forecast', arguments: { ticker: 'AAPL' } } },
      { 'x-api-key': FREE_KEY }
    );
    const forecastData = JSON.parse(forecastRes.json.result.content[0].text);
    assert.equal(forecastData.model_label, EXPERIMENTAL_MODEL_LABEL);
    assert.equal(forecastData.return_rank, 5);
    assert.equal(forecastData.horizon, '20 trading days');
    assert.equal(forecastData.disclaimer, MCP_DISCLAIMER);

    // 7. check_portfolio computes exact failing share
    const portRes = await mcpRpc(
      baseUrl,
      {
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: {
          name: 'check_portfolio',
          arguments: {
            holdings: [
              { ticker: 'AAPL', weight: 75 },
              { ticker: 'JPM', weight: 25 },
            ],
          },
        },
      },
      { 'x-api-key': FREE_KEY }
    );
    const portData = JSON.parse(portRes.json.result.content[0].text);
    assert.equal(portData.summary.compliant_weight_pct, 75);
    assert.equal(portData.summary.failing_weight_pct, 25);
    assert.equal(portData.disclaimer, MCP_DISCLAIMER);

    // 8. User tools blocked with free key, allowed with OAuth JWT
    const watchBlocked = await mcpRpc(
      baseUrl,
      { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'get_my_watchlist', arguments: {} } },
      { 'x-api-key': FREE_KEY }
    );
    assert.equal(watchBlocked.json.result.isError, true);

    const userJwt = jwt.sign({ id: 'user-123' }, TEST_SECRET, { expiresIn: '15m' });
    const watchOk = await mcpRpc(
      baseUrl,
      { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'get_my_watchlist', arguments: {} } },
      { Authorization: `Bearer ${userJwt}` }
    );
    assert.equal(watchOk.json.result.isError, false);
    const watchData = JSON.parse(watchOk.json.result.content[0].text);
    assert.equal(watchData.count, 1);
    assert.equal(watchData.stocks[0].ticker, 'AAPL');

    const alertsOk = await mcpRpc(
      baseUrl,
      { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'get_compliance_alerts', arguments: { unread_only: true } } },
      { Authorization: `Bearer ${userJwt}` }
    );
    assert.equal(alertsOk.json.result.isError, false);
    const alertsData = JSON.parse(alertsOk.json.result.content[0].text);
    assert.equal(alertsData.unread_count, 1);
    assert.equal(alertsData.alerts[0].ticker, 'AAPL');
  } finally {
    server.close();
  }
});

test('MCP rate limiter enforces per-key request limits with 429 + Retry-After', async () => {
  const { server, baseUrl } = await startTestServer(2);
  try {
    const r1 = await mcpRpc(baseUrl, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { 'x-api-key': FREE_KEY });
    const r2 = await mcpRpc(baseUrl, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, { 'x-api-key': FREE_KEY });
    const r3 = await mcpRpc(baseUrl, { jsonrpc: '2.0', id: 3, method: 'tools/list' }, { 'x-api-key': FREE_KEY });

    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 429);
    assert.ok(Number(r3.headers.get('retry-after')) >= 1);
  } finally {
    server.close();
  }
});
