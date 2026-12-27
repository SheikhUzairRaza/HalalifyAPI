import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { logMcpToolCall } from './auth.js';
export const MCP_DISCLAIMER = 'Not financial or religious advice.';
export const EXPERIMENTAL_MODEL_LABEL = 'Experimental model';
export function getChecksUsedList() {
    return [
        'Halal Terminal S&P 500 Shariah Compliance Dataset (CC BY 4.0)',
        'Active methodology: FTSE Shariah standard',
        'Additional reference methodologies: AAOIFI, DJIM, MSCI, S&P, and Overall',
    ];
}
export function formatScreeningVerdict(status) {
    const normalized = String(status || '').trim().toLowerCase();
    if (normalized === 'compliant' || normalized === 'pass' || normalized === 'halal') {
        return 'Compliant';
    }
    if (normalized === 'non-compliant' ||
        normalized === 'non_compliant' ||
        normalized === 'fail' ||
        normalized === 'not halal') {
        return 'Non-compliant';
    }
    return 'Insufficient data';
}
function buildStandardsRows(company) {
    const rec = company?.provider_record || null;
    if (!company) {
        return [
            { standard: 'FTSE (Active)', status: 'Insufficient data' },
            { standard: 'AAOIFI', status: 'Insufficient data' },
            { standard: 'DJIM', status: 'Insufficient data' },
            { standard: 'MSCI', status: 'Insufficient data' },
            { standard: 'S&P', status: 'Insufficient data' },
            { standard: 'Overall', status: 'Insufficient data' },
        ];
    }
    return [
        {
            standard: 'FTSE (Active)',
            status: formatScreeningVerdict(rec?.ftse ?? rec?.status_ftse ?? company.status),
        },
        { standard: 'AAOIFI', status: formatScreeningVerdict(rec?.aaoifi ?? rec?.status_aaoifi) },
        { standard: 'DJIM', status: formatScreeningVerdict(rec?.djim ?? rec?.status_djim) },
        { standard: 'MSCI', status: formatScreeningVerdict(rec?.msci ?? rec?.status_msci) },
        { standard: 'S&P', status: formatScreeningVerdict(rec?.sp ?? rec?.status_sp) },
        { standard: 'Overall', status: formatScreeningVerdict(rec?.overall_status) },
    ];
}
function buildScreeningMap(snapshot) {
    const map = new Map();
    const list = Array.isArray(snapshot?.companies) ? snapshot.companies : [];
    for (const company of list) {
        const key = String(company.ticker || '').trim().toUpperCase();
        if (key)
            map.set(key, company);
    }
    return map;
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
                checks_used: getChecksUsedList(),
                disclaimer: MCP_DISCLAIMER,
            }, true);
        }
        try {
            const payload = await fn();
            // Guarantee mandatory fields exist on EVERY single tool answer
            const enriched = {
                ...payload,
                data_date: payload.data_date ?? 'Not available',
                checks_used: payload.checks_used ?? getChecksUsedList(),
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
                checks_used: getChecksUsedList(),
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
            checks_used: getChecksUsedList(),
        };
    }));
    // 2. check_stock
    server.registerTool('check_stock', {
        title: 'Check Stock Shariah Screening',
        description: 'Check a single stock\'s Shariah screening verdict using Halal Terminal\'s S&P 500 Shariah Compliance Dataset ' +
            '(active FTSE methodology plus AAOIFI, DJIM, MSCI, S&P, and Overall comparisons), purification rate if present, ' +
            'and the screening date. Missing data is always returned as "Insufficient data". ' +
            'Examples: check_stock({ ticker: "AAPL" }), check_stock({ ticker: "JPM" }).',
        inputSchema: {
            ticker: z.string().min(1).max(15).describe('US stock ticker symbol, e.g. "AAPL", "MSFT", "JPM".'),
        },
        annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
        },
    }, async ({ ticker }) => runLogged('check_stock', false, async () => {
        const target = ticker.trim().toUpperCase();
        const [stock, snapshot] = await Promise.all([
            restClient.findStockByTicker(target),
            restClient.getPublicScreening(),
        ]);
        const screeningMap = buildScreeningMap(snapshot);
        const screened = screeningMap.get(target) || null;
        if (!stock && !screened) {
            return {
                ticker: target,
                found: false,
                verdict: 'Insufficient data',
                message: `Ticker "${target}" was not found in HalalifyAI's active 50-stock US universe.`,
                data_date: snapshot?.published_on || snapshot?.as_of || 'Not available',
                checks_used: getChecksUsedList(),
            };
        }
        const verdict = formatScreeningVerdict(screened?.status);
        const purificationRaw = screened?.provider_record?.purification_rate;
        const purificationRate = purificationRaw !== null && purificationRaw !== undefined && Number.isFinite(Number(purificationRaw))
            ? Number(purificationRaw)
            : null;
        return {
            ticker: screened?.ticker || stock?.ticker || target,
            name: screened?.name || stock?.name || target,
            sector: screened?.sector || stock?.sector || 'Not available',
            provider: snapshot?.provider || 'Halal Terminal',
            active_methodology: screened?.methodology || snapshot?.methodology || 'FTSE',
            verdict,
            purification_rate_pct: purificationRate,
            standards: buildStandardsRows(screened),
            screened_on: screened?.screened_on || null,
            published_on: screened?.published_on || snapshot?.published_on || null,
            source_url: screened?.source_url || snapshot?.source_url || null,
            license_url: snapshot?.license_url || null,
            data_date: screened?.screened_on ||
                screened?.published_on ||
                snapshot?.published_on ||
                snapshot?.as_of ||
                stock?.latest_price?.date ||
                'Not available',
            checks_used: getChecksUsedList(),
        };
    }));
    // 3. list_compliant_stocks
    server.registerTool('list_compliant_stocks', {
        title: 'List Screened Stocks by Sector & Verdict',
        description: 'List stocks in the HalalifyAI universe filtered by sector and Halal Terminal FTSE screening verdict. ' +
            'Examples: list_compliant_stocks({ sector: "Technology", verdict: "compliant" }), ' +
            'list_compliant_stocks({ verdict: "non_compliant" }).',
        inputSchema: {
            sector: z.string().max(60).optional().describe('Optional sector filter, e.g. "Technology", "Healthcare", "Financials".'),
            verdict: z
                .enum(['compliant', 'non_compliant', 'insufficient_data', 'all'])
                .optional()
                .describe('Screening verdict filter. Default: "compliant".'),
            limit: z.number().int().min(1).max(50).optional().describe('Maximum stocks to return (1-50, default 25).'),
        },
        annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
        },
    }, async ({ sector, verdict, limit }) => runLogged('list_compliant_stocks', false, async () => {
        const targetVerdict = verdict ?? 'compliant';
        const maxRows = limit ?? 25;
        const sectorNeedle = sector?.trim().toLowerCase() || '';
        const [allStocks, snapshot] = await Promise.all([
            restClient.listAllStocks(),
            restClient.getPublicScreening(),
        ]);
        const screeningMap = buildScreeningMap(snapshot);
        const enriched = allStocks.map((s) => {
            const key = String(s.ticker || '').trim().toUpperCase();
            const screened = screeningMap.get(key) || null;
            const normalizedVerdict = formatScreeningVerdict(screened?.status);
            const statusKey = normalizedVerdict === 'Compliant'
                ? 'compliant'
                : normalizedVerdict === 'Non-compliant'
                    ? 'non_compliant'
                    : 'insufficient_data';
            return { stock: s, screened, normalizedVerdict, statusKey };
        });
        const filtered = enriched.filter(({ stock, screened, statusKey }) => {
            const matchesVerdict = targetVerdict === 'all' || statusKey === targetVerdict;
            const sectorValue = screened?.sector || stock.sector || '';
            const matchesSector = !sectorNeedle || String(sectorValue).toLowerCase().includes(sectorNeedle);
            return matchesVerdict && matchesSector;
        });
        const dataDate = getLatestDate([
            snapshot?.published_on,
            snapshot?.as_of,
            ...filtered.map((item) => item.screened?.screened_on || item.stock.latest_price?.date),
        ]);
        return {
            provider: snapshot?.provider || 'Halal Terminal',
            active_methodology: snapshot?.methodology || 'FTSE',
            filters: {
                sector: sector || 'All sectors',
                verdict: targetVerdict === 'all'
                    ? 'All verdicts'
                    : formatScreeningVerdict(targetVerdict),
            },
            total_matches: filtered.length,
            stocks: filtered.slice(0, maxRows).map(({ stock, screened, normalizedVerdict }) => ({
                ticker: stock.ticker,
                name: screened?.name || stock.name,
                sector: screened?.sector || stock.sector || 'Not available',
                verdict: normalizedVerdict,
                screened_on: screened?.screened_on || null,
                latest_price: stock.latest_price?.close !== undefined ? Number(stock.latest_price.close) : null,
            })),
            data_date: dataDate,
            checks_used: getChecksUsedList(),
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
        title: 'Check Portfolio Shariah Screening Breakdown',
        description: 'Check a list of stock tickers and portfolio weights against Halal Terminal\'s FTSE Shariah screening dataset, ' +
            'returning each stock\'s verdict across all 5 standards and the exact percentage of the portfolio that fails screening. ' +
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
        },
        annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
        },
    }, async ({ holdings }) => runLogged('check_portfolio', false, async () => {
        const [allStocks, snapshot] = await Promise.all([
            restClient.listAllStocks(),
            restClient.getPublicScreening(),
        ]);
        const stockByTicker = new Map(allStocks.map((s) => [String(s.ticker || '').trim().toUpperCase(), s]));
        const screeningMap = buildScreeningMap(snapshot);
        const totalRawWeight = holdings.reduce((acc, h) => acc + h.weight, 0);
        let compliantWeightPct = 0;
        let failingWeightPct = 0;
        let insufficientWeightPct = 0;
        const dates = [snapshot?.published_on, snapshot?.as_of];
        const results = holdings.map((holding) => {
            const ticker = holding.ticker.trim().toUpperCase();
            const weightPct = totalRawWeight > 0 ? Number(((holding.weight / totalRawWeight) * 100).toFixed(2)) : 0;
            const stock = stockByTicker.get(ticker) || null;
            const screened = screeningMap.get(ticker) || null;
            if (!stock && !screened) {
                insufficientWeightPct += weightPct;
                return {
                    ticker,
                    name: 'Not in HalalifyAI universe',
                    weight_pct: weightPct,
                    verdict: 'Insufficient data',
                    standards: buildStandardsRows(null),
                };
            }
            dates.push(screened?.screened_on, stock?.latest_price?.date);
            const verdict = formatScreeningVerdict(screened?.status);
            if (verdict === 'Compliant')
                compliantWeightPct += weightPct;
            else if (verdict === 'Non-compliant')
                failingWeightPct += weightPct;
            else
                insufficientWeightPct += weightPct;
            return {
                ticker: screened?.ticker || stock?.ticker || ticker,
                name: screened?.name || stock?.name || ticker,
                sector: screened?.sector || stock?.sector || 'Not available',
                weight_pct: weightPct,
                verdict,
                standards: buildStandardsRows(screened),
            };
        });
        return {
            provider: snapshot?.provider || 'Halal Terminal',
            active_methodology: snapshot?.methodology || 'FTSE',
            holdings_count: results.length,
            summary: {
                compliant_weight_pct: Number(compliantWeightPct.toFixed(2)),
                failing_weight_pct: Number(failingWeightPct.toFixed(2)),
                insufficient_data_weight_pct: Number(insufficientWeightPct.toFixed(2)),
            },
            holdings: results,
            data_date: getLatestDate(dates),
            checks_used: getChecksUsedList(),
        };
    }));
    // 6. get_my_watchlist (Requires OAuth sign-in)
    server.registerTool('get_my_watchlist', {
        title: 'Get Signed-In User Watchlist',
        description: 'Return the stocks on the signed-in user\'s HalalifyAI watchlist with their latest prices and Halal Terminal FTSE screening verdicts. ' +
            'Requires OAuth sign-in to a HalalifyAI account. Example: get_my_watchlist({}).',
        inputSchema: {},
        annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
        },
    }, async () => runLogged('get_my_watchlist', true, async () => {
        const [watchlist, snapshot] = await Promise.all([
            restClient.getMyWatchlist(auth.accessToken),
            restClient.getPublicScreening().catch(() => null),
        ]);
        const items = Array.isArray(watchlist?.items) ? watchlist.items : [];
        const screeningMap = buildScreeningMap(snapshot);
        const dates = [snapshot?.published_on, snapshot?.as_of];
        const stocks = items.map((entry) => {
            const s = entry.stock;
            const key = String(s?.ticker || '').trim().toUpperCase();
            const screened = screeningMap.get(key) || null;
            dates.push(screened?.screened_on, s?.latest_price?.date);
            return {
                ticker: s?.ticker || 'Unknown',
                name: screened?.name || s?.name || 'Unknown',
                sector: screened?.sector || s?.sector || 'Not available',
                latest_price: s?.latest_price?.close !== undefined ? Number(s.latest_price.close) : null,
                verdict: formatScreeningVerdict(screened?.status),
            };
        });
        return {
            count: stocks.length,
            stocks,
            data_date: getLatestDate(dates),
            checks_used: getChecksUsedList(),
        };
    }));
    // 7. get_compliance_alerts (Requires OAuth sign-in)
    server.registerTool('get_compliance_alerts', {
        title: 'Get Signed-In User Compliance Alerts',
        description: 'Return recent Shariah compliance changes and alerts for the signed-in user\'s followed stocks. ' +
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
            checks_used: getChecksUsedList(),
        };
    }));
    return server;
}
