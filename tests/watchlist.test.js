import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getUserWatchlist,
  addToWatchlist,
  removeFromWatchlist,
} from '../src/services/watchlist.service.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const STOCK_ID = '22222222-2222-4222-8222-222222222222';
const ENTRY_ID = '33333333-3333-4333-8333-333333333333';

test('getUserWatchlist returns serialized items, stock_ids, and count', async () => {
  const mockWatchlist = {
    async findAll() {
      return [
        {
          id: ENTRY_ID,
          stock_id: STOCK_ID,
          created_at: '2026-12-19T10:00:00.000Z',
          stock: {
            id: STOCK_ID,
            ticker: 'AAPL',
            name: 'Apple Inc.',
            sector: 'Technology',
            exchange: 'NASDAQ',
            logo_url: 'https://example.com/aapl.png',
            is_active: true,
          },
        },
      ];
    },
  };

  const result = await getUserWatchlist(USER_ID, { Watchlist: mockWatchlist, Stock: {} });
  assert.equal(result.count, 1);
  assert.deepEqual(result.stock_ids, [STOCK_ID]);
  assert.equal(result.items[0].stock.ticker, 'AAPL');
});

test('addToWatchlist rejects invalid UUID with 422', async () => {
  await assert.rejects(
    () => addToWatchlist(USER_ID, 'not-a-uuid', { Watchlist: {}, Stock: {} }),
    (error) => error.statusCode === 422
  );
});

test('addToWatchlist rejects unknown stock with 404', async () => {
  const mockStock = { async findOne() { return null; } };
  await assert.rejects(
    () => addToWatchlist(USER_ID, STOCK_ID, { Watchlist: {}, Stock: mockStock }),
    (error) => error.statusCode === 404
  );
});

test('addToWatchlist creates or reuses entry idempotently', async () => {
  const mockStock = {
    async findOne() {
      return {
        id: STOCK_ID,
        ticker: 'AAPL',
        name: 'Apple Inc.',
        sector: 'Technology',
        exchange: 'NASDAQ',
        logo_url: null,
        is_active: true,
      };
    },
  };
  const mockWatchlist = {
    async findOrCreate() {
      return [
        { id: ENTRY_ID, user_id: USER_ID, stock_id: STOCK_ID, created_at: '2026-12-19T10:00:00.000Z' },
        true,
      ];
    },
  };

  const result = await addToWatchlist(USER_ID, STOCK_ID, {
    Watchlist: mockWatchlist,
    Stock: mockStock,
  });
  assert.equal(result.created, true);
  assert.equal(result.item.stock_id, STOCK_ID);
  assert.equal(result.item.stock.ticker, 'AAPL');
});

test('removeFromWatchlist removes entry and reports removed boolean', async () => {
  const mockWatchlist = {
    async destroy() {
      return 1;
    },
  };

  const result = await removeFromWatchlist(USER_ID, STOCK_ID, { Watchlist: mockWatchlist });
  assert.deepEqual(result, { stock_id: STOCK_ID, removed: true });
});
