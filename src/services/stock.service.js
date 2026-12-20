import { Op } from 'sequelize';
import { Stock, MarketData, Feature, ComplianceCheck } from '../models/index.js';
import { getAlpacaAsset } from './alpaca.service.js';
import { getFinnhubSector } from './finnhub.service.js';
import { formatCompliancePayload } from './compliance.service.js';
import { ApiError } from '../utils/index.js';

/**
 * Add or fetch stock by ticker using Alpaca Markets metadata and Finnhub sector profile
 * @param {string} ticker - Stock symbol (e.g., 'AAPL')
 * @returns {Promise<{ stock: Stock, isNew: boolean }>}
 */
export const addStockService = async (ticker) => {
  const normalizedTicker = ticker.trim().toUpperCase();

  // 1. Fetch asset details from Alpaca Markets
  const alpacaAsset = await getAlpacaAsset(normalizedTicker);

  if (!alpacaAsset || !alpacaAsset.name) {
    throw new ApiError(400, `Could not retrieve valid name for stock symbol: ${normalizedTicker}`);
  }

  // 2. Fetch sector & logo from Finnhub API (GET https://finnhub.io/api/v1/stock/profile2?symbol={ticker})
  const finnhubProfile = await getFinnhubSector(normalizedTicker);
  const sector = finnhubProfile.sector || null;
  const logoUrl = finnhubProfile.logoUrl || null;

  // 3. Check if stock already exists in database
  let stock = await Stock.findOne({ where: { ticker: normalizedTicker } });

  if (stock) {
    // Update existing stock with latest Alpaca name/exchange and Finnhub sector/logo
    stock.name = alpacaAsset.name || stock.name;
    stock.exchange = alpacaAsset.exchange || stock.exchange;
    if (sector) {
      stock.sector = sector;
    }
    if (logoUrl) {
      stock.logo_url = logoUrl;
    }
    await stock.save();

    return { stock, isNew: false };
  }

  // 4. Create new stock record in database
  stock = await Stock.create({
    ticker: normalizedTicker,
    name: alpacaAsset.name,
    sector,
    exchange: alpacaAsset.exchange || null,
    logo_url: logoUrl,
    is_active: true,
  });

  return { stock, isNew: true };
};

/**
 * 1. GET /api/v1/stocks
 * Query: ?search=&sector=&exchange=&mode=standard&page=1&limit=20
 * Return each stock with its latest price (newest market_data row) and compliance badge { is_compliant, reason }.
 * Read only from own DB.
 */
export const getStocksService = async ({
  search,
  sector,
  exchange,
  mode = 'standard',
  is_active,
  page = 1,
  limit = 20,
}) => {
  const where = {};

  if (is_active !== undefined) {
    where.is_active = is_active;
  }

  if (sector) {
    where.sector = { [Op.like]: `%${sector.trim()}%` };
  }

  if (exchange) {
    where.exchange = { [Op.like]: `%${exchange.trim().toUpperCase()}%` };
  }

  if (search) {
    const term = `%${search.trim()}%`;
    where[Op.or] = [
      { ticker: { [Op.like]: term } },
      { name: { [Op.like]: term } },
    ];
  }

  const pageNum = parseInt(page, 10) || 1;
  const limitNum = parseInt(limit, 10) || 20;
  const offset = (pageNum - 1) * limitNum;
  const strictnessMode =
    String(mode || 'standard').trim().toLowerCase() === 'strict' ? 'strict' : 'standard';

  const { count, rows } = await Stock.findAndCountAll({
    where,
    limit: limitNum,
    offset,
    order: [['ticker', 'ASC']],
    attributes: ['id', 'ticker', 'name', 'sector', 'exchange', 'logo_url', 'is_active', 'created_at'],
  });

  // Attach latest price, market cap, and full compliance check details for each stock
  const stocksWithLatestPrice = await Promise.all(
    rows.map(async (stock) => {
      const [latestPriceRow, latestFeatureRow, complianceRow] = await Promise.all([
        MarketData.findOne({
          where: { stock_id: stock.id },
          order: [['date', 'DESC']],
          attributes: ['close', 'date'],
        }),
        Feature.findOne({
          where: { stock_id: stock.id },
          order: [['date', 'DESC']],
          attributes: ['market_cap', 'debt_to_assets', 'date'],
        }),
        ComplianceCheck.findOne({
          where: { stock_id: stock.id, strictness_mode: strictnessMode },
          attributes: [
            'is_compliant',
            'sector_pass',
            'debt_pass',
            'reason',
            'debt_to_assets_used',
            'sector_used',
            'checked_at',
          ],
        }),
      ]);

      return {
        id: stock.id,
        ticker: stock.ticker,
        name: stock.name,
        sector: stock.sector,
        exchange: stock.exchange,
        logo_url: stock.logo_url ?? null,
        is_active: stock.is_active,
        created_at: stock.created_at,
        market_cap: latestFeatureRow?.market_cap ?? null,
        financial_data_date: latestFeatureRow?.date ?? null,
        latest_price: latestPriceRow
          ? {
              close: latestPriceRow.close,
              date: latestPriceRow.date,
            }
          : null,
        compliance: formatCompliancePayload(
          complianceRow,
          strictnessMode,
          latestFeatureRow?.date || null,
          stock
        ),
      };
    })
  );

  return {
    stocks: stocksWithLatestPrice,
    pagination: {
      total: count,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(count / limitNum) || 1,
    },
  };
};

/**
 * 2. GET /api/v1/stocks/:id?mode=standard
 * One response with: ticker, name, sector, exchange,
 * latest_price {close, date} from newest market_data row,
 * fundamentals {debt_ratio, debt_to_assets, pe_ratio, market_cap} from newest features row,
 * compliance {is_compliant, reason} from compliance_checks row for requested mode.
 * Wrong id returns 404. If no price, features, or compliance yet, returns null for that part.
 */
export const getStockByIdService = async (id, mode = 'standard') => {
  const stock = await Stock.findByPk(id, {
    attributes: ['id', 'ticker', 'name', 'sector', 'exchange', 'logo_url', 'is_active', 'created_at'],
  });

  if (!stock) {
    throw new ApiError(404, `Stock not found with ID: ${id}`);
  }

  const strictnessMode =
    String(mode || 'standard').trim().toLowerCase() === 'strict' ? 'strict' : 'standard';

  // Fetch newest market_data row, newest features row, and compliance check row in parallel
  const [latestPriceRow, latestFeatureRow, complianceRow] = await Promise.all([
    MarketData.findOne({
      where: { stock_id: stock.id },
      order: [['date', 'DESC']],
      attributes: ['close', 'date'],
    }),
    Feature.findOne({
      where: { stock_id: stock.id },
      order: [['date', 'DESC']],
      attributes: ['date', 'debt_ratio', 'debt_to_assets', 'pe_ratio', 'market_cap'],
    }),
    ComplianceCheck.findOne({
      where: { stock_id: stock.id, strictness_mode: strictnessMode },
      attributes: [
        'is_compliant',
        'sector_pass',
        'debt_pass',
        'reason',
        'debt_to_assets_used',
        'sector_used',
        'checked_at',
      ],
    }),
  ]);

  return {
    id: stock.id,
    ticker: stock.ticker,
    name: stock.name,
    sector: stock.sector,
    exchange: stock.exchange,
    logo_url: stock.logo_url ?? null,
    is_active: stock.is_active,
    created_at: stock.created_at,
    market_cap: latestFeatureRow?.market_cap ?? null,
    financial_data_date: latestFeatureRow?.date ?? null,
    latest_price: latestPriceRow
      ? {
          close: latestPriceRow.close,
          date: latestPriceRow.date,
        }
      : null,
    fundamentals: latestFeatureRow
      ? {
          date: latestFeatureRow.date,
          debt_ratio: latestFeatureRow.debt_ratio,
          debt_to_assets: latestFeatureRow.debt_to_assets,
          pe_ratio: latestFeatureRow.pe_ratio,
          market_cap: latestFeatureRow.market_cap,
        }
      : null,
    compliance: formatCompliancePayload(
      complianceRow,
      strictnessMode,
      latestFeatureRow?.date || null
    ),
  };
};

/**
 * 3. GET /api/v1/stocks/:id/market-data?from=&to=&sort=
 * Rows in date range, sorted by date (default ascending). Default to last 90 days if no range given.
 * Wrong id returns 404.
 */
export const getStockMarketDataHistoryService = async (id, { from, to, sort = 'asc' }) => {
  const stock = await Stock.findByPk(id, {
    attributes: ['id', 'ticker'],
  });

  if (!stock) {
    throw new ApiError(404, `Stock not found with ID: ${id}`);
  }

  // Calculate default range (last 90 days)
  const today = new Date();
  const defaultFrom = new Date(today.getTime() - 90 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
  const defaultTo = today.toISOString().split('T')[0];

  const startDate = from || defaultFrom;
  const endDate = to || defaultTo;
  const sortDirection = String(sort).toUpperCase() === 'DESC' ? 'DESC' : 'ASC';

  const rows = await MarketData.findAll({
    where: {
      stock_id: stock.id,
      date: {
        [Op.between]: [startDate, endDate],
      },
    },
    order: [['date', sortDirection]],
    attributes: ['id', 'date', 'open', 'high', 'low', 'close', 'volume'],
  });

  return {
    stock_id: stock.id,
    ticker: stock.ticker,
    range: {
      from: startDate,
      to: endDate,
    },
    sort: sortDirection.toLowerCase(),
    count: rows.length,
    data: rows,
  };
};

/**
 * 4. GET /api/v1/stocks/:id/features?full=false
 * Fundamentals history, newest first.
 * Exclude technical_indicators JSON unless ?full=true.
 * Wrong id returns 404.
 */
export const getStockFeaturesHistoryService = async (id, { full = false }) => {
  const stock = await Stock.findByPk(id, {
    attributes: ['id', 'ticker'],
  });

  if (!stock) {
    throw new ApiError(404, `Stock not found with ID: ${id}`);
  }

  const isFull = full === true || full === 'true' || full === 1 || full === '1';
  const attributes = ['id', 'date', 'debt_ratio', 'debt_to_assets', 'pe_ratio', 'market_cap'];

  if (isFull) {
    attributes.push('technical_indicators');
  }

  const rows = await Feature.findAll({
    where: { stock_id: stock.id },
    order: [['date', 'DESC']],
    attributes,
  });

  return {
    stock_id: stock.id,
    ticker: stock.ticker,
    full: isFull,
    count: rows.length,
    data: rows,
  };
};

export default {
  addStockService,
  getStocksService,
  getStockByIdService,
  getStockMarketDataHistoryService,
  getStockFeaturesHistoryService,
};
