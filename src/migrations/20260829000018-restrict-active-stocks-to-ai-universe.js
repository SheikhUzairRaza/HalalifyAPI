import { Op } from 'sequelize';
import { PREDICTION_UNIVERSE } from '../config/predictionUniverse.js';

/**
 * Migration: Restrict active stocks (`is_active = true`) to the approved 50-stock AI universe
 * so Dashboard, Search, Watchlist, Stock Screening, Forecasts, and Stock Detail all share
 * the exact same 50-company cohort. Historical rows for the remaining tickers are preserved
 * with `is_active = false`.
 */
export async function up(queryInterface) {
  const activeTickers = PREDICTION_UNIVERSE.tickers.map((t) => String(t).trim().toUpperCase());

  await queryInterface.bulkUpdate(
    'stocks',
    { is_active: true },
    { ticker: { [Op.in]: activeTickers } }
  );

  await queryInterface.bulkUpdate(
    'stocks',
    { is_active: false },
    { ticker: { [Op.notIn]: activeTickers } }
  );
}

export async function down(queryInterface) {
  await queryInterface.bulkUpdate('stocks', { is_active: true }, {});
}
