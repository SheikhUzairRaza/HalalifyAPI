import { Stock, Watchlist } from '../models/index.js';
import { ApiError } from '../utils/index.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function assertValidStockId(stockId) {
  if (typeof stockId !== 'string' || !UUID_REGEX.test(stockId.trim())) {
    throw new ApiError(422, 'Valid stock_id UUID is required');
  }
  return stockId.trim();
}

function serializeWatchlistEntry(entry) {
  const plain = entry.get ? entry.get({ plain: true }) : entry;
  return {
    id: plain.id,
    stock_id: plain.stock_id,
    added_at: plain.created_at || plain.createdAt,
    stock: plain.stock
      ? {
          id: plain.stock.id,
          ticker: plain.stock.ticker,
          name: plain.stock.name,
          sector: plain.stock.sector,
          exchange: plain.stock.exchange,
          logo_url: plain.stock.logo_url,
          is_active: plain.stock.is_active,
        }
      : null,
  };
}

export async function getUserWatchlist(userId, deps = {}) {
  const WatchlistModel = deps.Watchlist || Watchlist;
  const StockModel = deps.Stock || Stock;

  const entries = await WatchlistModel.findAll({
    where: { user_id: userId },
    include: [
      {
        model: StockModel,
        as: 'stock',
        where: { is_active: true },
        attributes: ['id', 'ticker', 'name', 'sector', 'exchange', 'logo_url', 'is_active'],
      },
    ],
    order: [['created_at', 'DESC']],
  });

  const items = entries.map(serializeWatchlistEntry);
  return {
    items,
    stock_ids: items.map((item) => item.stock_id),
    count: items.length,
  };
}

export async function addToWatchlist(userId, rawStockId, deps = {}) {
  const WatchlistModel = deps.Watchlist || Watchlist;
  const StockModel = deps.Stock || Stock;
  const stockId = assertValidStockId(rawStockId);

  const stock = await StockModel.findOne({
    where: { id: stockId, is_active: true },
    attributes: ['id', 'ticker', 'name', 'sector', 'exchange', 'logo_url', 'is_active'],
  });

  if (!stock) {
    throw new ApiError(404, 'Stock not found');
  }

  const [entry, created] = await WatchlistModel.findOrCreate({
    where: { user_id: userId, stock_id: stockId },
    defaults: { user_id: userId, stock_id: stockId },
  });

  const plainEntry = entry.get ? entry.get({ plain: true }) : entry;
  const plainStock = stock.get ? stock.get({ plain: true }) : stock;

  return {
    created,
    item: serializeWatchlistEntry({
      ...plainEntry,
      stock: plainStock,
    }),
  };
}

export async function removeFromWatchlist(userId, rawStockId, deps = {}) {
  const WatchlistModel = deps.Watchlist || Watchlist;
  const stockId = assertValidStockId(rawStockId);

  const deletedCount = await WatchlistModel.destroy({
    where: { user_id: userId, stock_id: stockId },
  });

  return {
    stock_id: stockId,
    removed: deletedCount > 0,
  };
}

export default {
  getUserWatchlist,
  addToWatchlist,
  removeFromWatchlist,
};
