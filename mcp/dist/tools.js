import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { logMcpToolCall } from './auth.js';
export const MCP_DISCLAIMER = 'Not financial or religious advice.';
export const EXPERIMENTAL_MODEL_LABEL = 'Experimental model';
export function getChecksUsedList(mode = 'standard') {
    const limitPct = mode === 'strict' ? '25%' : '33%';
    return [
        `Business activity & sector (${mode} rules)`,
        `Debt to total assets (< ${limitPct} ${mode} limit)`,
    ];
}
export function formatVerdictLabel(status) {
    if (status === 'compliant')
        return 'Compliant';
    if (status === 'non_compliant')
        return 'Non-compliant';
    return 'Insufficient data';
}
function formatRatioPercent(value) {
    if (value === null || value === undefined || value === '')
        return null;
    const num = Number(value);
    if (!Number.isFinite(num))
        return null;
    const pct = num <= 1.5 ? num * 100 : num;
    return `${pct.toFixed(1)}%`;
}
function formatCheckRows(compliance, mode) {
    const limitPct = mode === 'strict' ? 0.25 : 0.33;
    if (!compliance) {
        return [
            {
                name: 'Business activity & sector',
                status: 'Insufficient data',
                value: 'Not available',
                limit: 'Must be a permitted business',
            },
            {
                name: 'Debt to total assets',
                status: 'Insufficient data',
                value: 'Not available',
                limit: `${Math.round(limitPct * 100)}%`,
            },
        ];
    }
    const rawChecks = Array.isArray(compliance.checks)
        ? compliance.checks
        : [
            {
                key: 'business_activity',
                name: 'Business activity & sector',
                status: compliance.sector_used
                    ? compliance.sector_pass
                        ? 'pass'
                        : 'fail'
                    : 'insufficient_data',
                passed: Boolean(compliance.sector_pass),
                value: compliance.sector_used,
                limit: 'Must be a permitted business',
                unit: 'sector',
            },
            {
                key: 'debt_to_assets',
                name: 'Debt to total assets',
                status: compliance.debt_to_assets_used !== null && compliance.debt_to_assets_used !== undefined
                    ? compliance.debt_pass
                        ? 'pass'
                        : 'fail'
                    : 'insufficient_data',
                passed: Boolean(compliance.debt_pass),
                value: compliance.debt_to_assets_used,
                limit: compliance.debt_limit ?? limitPct,
                unit: 'ratio',
            },
        ];
    return rawChecks.map((check) => {
        const isRatio = check.unit === 'ratio' || check.key === 'debt_to_assets';
        return {
            name: check.name,
            status: check.status === 'pass'
                ? 'Pass'
                : check.status === 'fail'
                    ? 'Fail'
                    : 'Insufficient data',
            value: check.value === null || check.value === undefined
                ? 'Insufficient data'
                : isRatio
                    ? formatRatioPercent(check.value) || 'Insufficient data'
                    : String(check.value),
            limit: check.limit === null || check.limit === undefined
                ? 'Not specified'
                : isRatio
                    ? formatRatioPercent(check.limit) || String(check.limit)
                    : String(check.limit),
        };
    });
}
function buildToolResult(payload, isError = false) {
    return {
        isError,
        content: [
            {
                type: 'text',
                text: JSON.stringify(payload, null, 2),
            },
        ],
    };
}
function getLatestDate(dates) {
    const valid = dates
        .filter((d) => typeof d === 'string' && d.trim().length > 0)
        .map((d) => d.slice(0, 10))
        .sort();
    return valid.length ? valid[valid.length - 1] : 'Not available';
}
export function createHalalifyMcpServer(deps) {
    const { restClient, auth } = deps;
    const server = new McpServer({
        name: 'halalify-ai-mcp',
        version: '1.0.0',
    });
    const runLogged = async (toolName, requiresOAuth, fn) => {
        const started = performance.now();
        if (requiresOAuth && (auth.kind !== 'oauth_user' || !auth.accessToken)) {
            logMcpToolCall({
                tool: toolName,
                authKind: auth.kind,
                keyHash: auth.keyHash,
                status: 'unauthorized',
                durationMs: performance.now() - started,
            });
            return buildToolResult({
                error: 'Sign-in required',
                message: `The ${toolName} tool requires signing in to your HalalifyAI account via OAuth. Public stock screening and forecast tools work with a free key.`,
                data_date: new Date().toISOString().slice(0, 10),
                checks_used: getChecksUsedList('standard'),
                disclaimer: MCP_DISCLAIMER,
            }, true);
        }
        try {
            const payload = await fn();
            // Guarantee mandatory fields exist on EVERY single tool answer
            const enriched = {
                ...payload,
                data_date: payload.data_date ?? 'Not available',
                checks_used: payload.checks_used ?? getChecksUsedList('standard'),
                disclaimer: MCP_DISCLAIMER,
            };
            logMcpToolCall({
                tool: toolName,
                authKind: auth.kind,
                keyHash: auth.keyHash,
                status: 'ok',
                durationMs: performance.now() - started,
            });
            return buildToolResult(enriched, false);
        }
        catch (err) {
            logMcpToolCall({
                tool: toolName,
                authKind: auth.kind,
                keyHash: auth.keyHash,
                status: 'error',
                durationMs: performance.now() - started,
            });
            const message = err instanceof Error ? err.message : 'Unable to fetch data from HalalifyAI right now.';
            return buildToolResult({
                error: 'HalalifyAI request failed',
                message,
                data_date: 'Not available',
                checks_used: getChecksUsedList('standard'),
                disclaimer: MCP_DISCLAIMER,
            }, true);
        }
    };
    // 1. search_stocks
    server.registerTool('search_stocks', {
        title: 'Search US Stocks',
        description: 'Find a stock in the HalalifyAI US stock universe by company name or ticker symbol. ' +
            'Use this first when the user gives a company name instead of a ticker. ' +
            'Examples: search_stocks({ query: "Apple" }), search_stocks({ query: "NVDA" }).',
        inputSchema: {
            query: z.string().min(1).max(80).describe('Company name or ticker symbol, e.g. "Apple" or "NVDA".'),
            limit: z.number().int().min(1).max(25).optional().describe('Maximum number of results (1-25, default 10).'),
        },
        annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
        },
    }, async ({ query, limit }) => runLogged('search_stocks', false, async () => {
        const stocks = await restClient.searchStocks(query, limit ?? 10);
        const dataDate = getLatestDate(stocks.map((s) => s.latest_price?.date));
        return {
            query,
            count: stocks.length,
            stocks: stocks.map((s) => ({
                ticker: s.ticker,
                name: s.name,
                sector: s.sector || 'Not available',
                exchange: s.exchange || 'Not available',
                latest_price: s.latest_price?.close !== undefined ? Number(s.latest_price.close) : null,
                price_date: s.latest_price?.date || null,
            })),
            data_date: dataDate,
            checks_used: getChecksUsedList('standard'),
        };
    }));
    // 2. check_stock
    server.registerTool('check_stock', {
        title: 'Check Stock Shariah Compliance',
        description: 'Check a single stock\'s Shariah screening verdict, every individual check with its value and limit, ' +
            'and the date of the financial data used. Missing data is always returned as "Insufficient data". ' +
            'Examples: check_stock({ ticker: "AAPL" }), check_stock({ ticker: "INTC", mode: "strict" }).',
        inputSchema: {
            ticker: z.string().min(1).max(15).describe('US stock ticker symbol, e.g. "AAPL", "MSFT", "JPM".'),
            mode: z
                .enum(['standard', 'strict'])
                .optional()
                .describe('Screening strictness mode: "standard" (33% debt limit) or "strict" (25% debt limit). Default: "standard".'),
        },
        annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
        },
    }, async ({ ticker, mode }) => runLogged('check_stock', false, async () => {
        const resolvedMode = mode ?? 'standard';
        const stock = await restClient.findStockByTicker(ticker);
        if (!stock) {
            return {
                ticker: ticker.trim().toUpperCase(),
                found: false,
                verdict: 'Insufficient data',
                message: `Ticker "${ticker.trim().toUpperCase()}" was not found in HalalifyAI's active 50-stock US universe.`,
                data_date: 'Not available',
                checks_used: getChecksUsedList(resolvedMode),
            };
        }
        const complianceRes = await restClient.getStockCompliance(stock.id, resolvedMode);
        const comp = complianceRes?.compliance ?? null;
        const verdict = formatVerdictLabel(comp?.status);
        return {
            ticker: stock.ticker,
            name: stock.name,
            sector: stock.sector || 'Not available',
            screening_mode: resolvedMode,
            verdict,
            summary: comp?.verdict_sentence ||
                comp?.reason ||
                'Insufficient data to issue a screening verdict.',
            checks: formatCheckRows(comp, resolvedMode),
            data_date: comp?.financial_data_date ||
                complianceRes?.financial_data_date ||
                stock.latest_price?.date ||
                'Not available',
            checked_at: comp?.checked_at || null,
            checks_used: getChecksUsedList(resolvedMode),
        };
    }));
    // 3. list_compliant_stocks
    server.registerTool('list_compliant_stocks', {
        title: 'List Screened Stocks by Sector & Verdict',
        description: 'List stocks in the HalalifyAI universe filtered by sector and compliance verdict. ' +
            'Examples: list_compliant_stocks({ sector: "Technology", verdict: "compliant" }), ' +
            'list_compliant_stocks({ verdict: "non_compliant", mode: "strict" }).',
        inputSchema: {
            sector: z.string().max(60).optional().describe('Optional sector filter, e.g. "Technology", "Healthcare", "Financials".'),
            verdict: z
                .enum(['compliant', 'non_compliant', 'insufficient_data', 'all'])
                .optional()
                .describe('Compliance verdict filter. Default: "compliant".'),
            mode: z.enum(['standard', 'strict']).optional().describe('Screening strictness mode. Default: "standard".'),
            limit: z.number().int().min(1).max(50).optional().describe('Maximum stocks to return (1-50, default 25).'),
        },
        annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
        },
    }, async ({ sector, verdict, mode, limit }) => runLogged('list_compliant_stocks', false, async () => {
        const resolvedMode = mode ?? 'standard';
        const targetVerdict = verdict ?? 'compliant';
        const maxRows = limit ?? 25;
        const sectorNeedle = sector?.trim().toLowerCase() || '';
        const allStocks = await restClient.listAllStocks(resolvedMode);
        const filtered = allStocks.filter((s) => {
            const status = s.compliance?.status || 'insufficient_data';
            const matchesVerdict = targetVerdict === 'all' || status === targetVerdict;
            const matchesSector = !sectorNeedle || String(s.sector || '').toLowerCase().includes(sectorNeedle);
            return matchesVerdict && matchesSector;
        });
        const dataDate = getLatestDate(filtered.flatMap((s) => [s.compliance?.financial_data_date, s.latest_price?.date]));
        return {
            screening_mode: resolvedMode,
            filters: {
                sector: sector || 'All sectors',
                verdict: targetVerdict === 'all' ? 'All verdicts' : formatVerdictLabel(targetVerdict),
            },
            total_matches: filtered.length,
            stocks: filtered.slice(0, maxRows).map((s) => ({
                ticker: s.ticker,
                name: s.name,
                sector: s.sector || 'Not available',
                verdict: formatVerdictLabel(s.compliance?.status),
                debt_to_assets: s.compliance?.debt_to_assets_used !== null &&
                    s.compliance?.debt_to_assets_used !== undefined
                    ? formatRatioPercent(s.compliance.debt_to_assets_used)
                    : 'Insufficient data',
                debt_limit: `${resolvedMode === 'strict' ? 25 : 33}%`,
                latest_price: s.latest_price?.close !== undefined ? Number(s.latest_price.close) : null,
            })),
            data_date: dataDate,
            checks_used: getChecksUsedList(resolvedMode),
        };
    }));
    // 4. get_forecast
    server.registerTool('get_forecast', {
        title: 'Get AI Return & Risk Forecast',
        description: 'Get the latest AI forecast for a US stock: return rank (1 to 50), expected return class (Higher/Middle/Lower), ' +
            'risk class (Low/Medium/High), date, and 20-trading-day horizon. Always labelled "Experimental model". ' +
            'Examples: get_forecast({ ticker: "NVDA" }), get_forecast({ ticker: "AAPL" }).',
        inputSchema: {
            ticker: z.string().min(1).max(15).describe('US stock ticker symbol, e.g. "NVDA" or "AAPL".'),
        },
        annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
        },
    }, async ({ ticker }) => runLogged('get_forecast', false, async () => {
        const target = ticker.trim().toUpperCase();
        const payload = await restClient.getLatestPredictions();
        const list = Array.isArray(payload?.predictions) ? payload.predictions : [];
        const match = list.find((p) => String(p.ticker || '').trim().toUpperCase() === target);
        if (!match) {
            return {
                ticker: target,
                found: false,
                model_label: EXPERIMENTAL_MODEL_LABEL,
                message: `No AI forecast is currently published for "${target}".`,
                data_date: payload?.as_of_session || 'Not available',
                checks_used: ['20-trading-day AI return rank & volatility model (Experimental model)'],
            };
        }
        const horizonDays = payload?.horizon_trading_sessions ?? 20;
        return {
            ticker: match.ticker,
            name: match.name,
            sector: match.sector || 'Not available',
            return_rank: match.return_rank,
            total_ranked_stocks: list.length,
            return_class: match.return_class,
            risk_class: match.risk_class,
            horizon: `${horizonDays} trading days`,
            model_label: EXPERIMENTAL_MODEL_LABEL,
            data_date: payload?.as_of_session || 'Not available',
            checks_used: [
                `AI return rank (1-${list.length}) and risk tier over ${horizonDays} trading days (${EXPERIMENTAL_MODEL_LABEL})`,
            ],
        };
    }));
    // 5. check_portfolio
    server.registerTool('check_portfolio', {
        title: 'Check Portfolio Compliance Breakdown',
        description: 'Check a list of stock tickers and portfolio weights, returning each stock\'s compliance verdict, ' +
            'check details, and the exact percentage of the portfolio that fails screening. ' +
            'Examples: check_portfolio({ holdings: [{ ticker: "AAPL", weight: 40 }, { ticker: "NVDA", weight: 35 }, { ticker: "JPM", weight: 25 }] }).',
        inputSchema: {
            holdings: z
                .array(z.object({
                ticker: z.string().min(1).max(15).describe('Stock ticker, e.g. "AAPL".'),
                weight: z.number().positive().describe('Portfolio weight (e.g. 25 for 25%, or 0.25).'),
            }))
                .min(1)
                .max(50)
                .describe('List of portfolio holdings with tickers and positive weights.'),
            mode: z.enum(['standard', 'strict']).optional().describe('Screening strictness mode. Default: "standard".'),
        },
        annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
        },
    }, async ({ holdings, mode }) => runLogged('check_portfolio', false, async () => {
        const resolvedMode = mode ?? 'standard';
        const allStocks = await restClient.listAllStocks(resolvedMode);
        const stockByTicker = new Map(allStocks.map((s) => [String(s.ticker || '').trim().toUpperCase(), s]));
        const totalRawWeight = holdings.reduce((acc, h) => acc + h.weight, 0);
        let compliantWeightPct = 0;
        let failingWeightPct = 0;
        let insufficientWeightPct = 0;
        const dates = [];
        const results = holdings.map((holding) => {
            const ticker = holding.ticker.trim().toUpperCase();
            const weightPct = totalRawWeight > 0 ? Number(((holding.weight / totalRawWeight) * 100).toFixed(2)) : 0;
            const stock = stockByTicker.get(ticker);
            if (!stock) {
                insufficientWeightPct += weightPct;
                return {
                    ticker,
                    name: 'Not in HalalifyAI universe',
                    weight_pct: weightPct,
                    verdict: 'Insufficient data',
                    reason: 'Ticker not found in HalalifyAI active 50-stock universe.',
                    checks: formatCheckRows(null, resolvedMode),
                };
            }
            dates.push(stock.compliance?.financial_data_date, stock.latest_price?.date);
            const status = stock.compliance?.status || 'insufficient_data';
            const verdict = formatVerdictLabel(status);
            if (status === 'compliant')
                compliantWeightPct += weightPct;
            else if (status === 'non_compliant')
                failingWeightPct += weightPct;
            else
                insufficientWeightPct += weightPct;
            return {
                ticker: stock.ticker,
                name: stock.name,
                sector: stock.sector || 'Not available',
                weight_pct: weightPct,
                verdict,
                reason: stock.compliance?.verdict_sentence ||
                    stock.compliance?.reason ||
                    'Insufficient data',
                checks: formatCheckRows(stock.compliance ?? null, resolvedMode),
            };
        });
        return {
            screening_mode: resolvedMode,
            holdings_count: results.length,
            summary: {
                compliant_weight_pct: Number(compliantWeightPct.toFixed(2)),
                failing_weight_pct: Number(failingWeightPct.toFixed(2)),
                insufficient_data_weight_pct: Number(insufficientWeightPct.toFixed(2)),
            },
            holdings: results,
            data_date: getLatestDate(dates),
            checks_used: getChecksUsedList(resolvedMode),
        };
    }));
    // 6. get_my_watchlist (Requires OAuth sign-in)
    server.registerTool('get_my_watchlist', {
        title: 'Get Signed-In User Watchlist',
        description: 'Return the stocks on the signed-in user\'s HalalifyAI watchlist with their latest prices and compliance verdicts. ' +
            'Requires OAuth sign-in to a HalalifyAI account. Example: get_my_watchlist({}).',
        inputSchema: {},
        annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
        },
    }, async () => runLogged('get_my_watchlist', true, async () => {
        const watchlist = await restClient.getMyWatchlist(auth.accessToken);
        const items = Array.isArray(watchlist?.items) ? watchlist.items : [];
        const dates = [];
        const stocks = items.map((entry) => {
            const s = entry.stock;
            dates.push(s?.compliance?.financial_data_date, s?.latest_price?.date);
            return {
                ticker: s?.ticker || 'Unknown',
                name: s?.name || 'Unknown',
                sector: s?.sector || 'Not available',
                latest_price: s?.latest_price?.close !== undefined ? Number(s.latest_price.close) : null,
                verdict: formatVerdictLabel(s?.compliance?.status),
            };
        });
        return {
            count: stocks.length,
            stocks,
            data_date: getLatestDate(dates),
            checks_used: getChecksUsedList('standard'),
        };
    }));
    // 7. get_compliance_alerts (Requires OAuth sign-in)
    server.registerTool('get_compliance_alerts', {
        title: 'Get Signed-In User Compliance Alerts',
        description: 'Return recent Shariah compliance changes and close-to-the-limit warnings for the signed-in user\'s followed stocks. ' +
            'Requires OAuth sign-in to a HalalifyAI account. ' +
            'Examples: get_compliance_alerts({}), get_compliance_alerts({ unread_only: true, limit: 10 }).',
        inputSchema: {
            limit: z.number().int().min(1).max(50).optional().describe('Maximum alerts to return (1-50, default 20).'),
            unread_only: z.boolean().optional().describe('If true, return only unread alerts. Default: false.'),
        },
        annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
        },
    }, async ({ limit, unread_only }) => runLogged('get_compliance_alerts', true, async () => {
        const res = await restClient.getComplianceAlerts(auth.accessToken, limit ?? 20);
        const rawAlerts = Array.isArray(res?.alerts) ? res.alerts : [];
        const filtered = unread_only ? rawAlerts.filter((a) => !a.is_read) : rawAlerts;
        const dates = filtered.map((a) => a.change?.financial_data_date || a.change?.detected_at);
        return {
            unread_count: Number(res?.unread_count) || 0,
            has_watchlist: Boolean(res?.has_watchlist),
            count: filtered.length,
            alerts: filtered.map((a) => ({
                is_read: Boolean(a.is_read),
                ticker: a.stock?.ticker || 'Unknown',
                company: a.stock?.short_name || a.stock?.name || 'Unknown',
                severity: a.change?.severity || 'data_unavailable',
                headline: a.change?.headline || 'Compliance update',
                detail: a.change?.detail_text || '',
                factual_summary: a.change?.factual_summary || '',
                financial_data_date: a.change?.financial_data_date || null,
                detected_at: a.change?.detected_at || a.created_at,
            })),
            data_date: getLatestDate(dates),
            checks_used: getChecksUsedList('standard'),
        };
    }));
    return server;
}
