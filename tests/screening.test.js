import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCREENING_AI_PATH,
  isValidCalendarDate,
  validateAiScreeningPayload,
  requestHalalTerminalScreening,
  getHalalTerminalScreeningService,
} from '../src/services/screening.service.js';
import { screeningQuerySchema } from '../src/routes/screening.routes.js';

const SAMPLE_AI_SNAPSHOT = {
  as_of: '2026-12-15',
  provider: 'Halal Terminal',
  methodology: 'Halal Terminal FTSE',
  published_on: '2026-12-01',
  release_revision: '5db6f3ccd4149516fa50073655ad873e80b3ff87',
  release_state: 'current_month',
  source_url:
    'https://raw.githubusercontent.com/goww7/sp500-shariah-compliance/5db6f3ccd4149516fa50073655ad873e80b3ff87/data/sp500-compliance.csv',
  provider_url: 'https://www.halalterminal.com/',
  dataset_url: 'https://github.com/goww7/sp500-shariah-compliance',
  license_url: 'https://creativecommons.org/licenses/by/4.0/',
  refresh: {
    status: 'checked',
    last_attempted_at: '2026-12-15T06:00:00Z',
    last_successful_check_at: '2026-12-15T06:00:02Z',
  },
  companies: [
    {
      ticker: 'INTC',
      name: 'Intel Corporation',
      methodology: 'Halal Terminal FTSE',
      status: 'Compliant',
      provider_verdict: 'compliant',
      provider_record: {
        symbol: 'INTC',
        name: 'Intel Corporation',
        overall_status: 'compliant',
        aaoifi: 'compliant',
        djim: 'compliant',
        ftse: 'compliant',
        msci: 'compliant',
        sp: 'compliant',
        purification_rate: '1.91',
        as_of_date: '2026-12-01',
      },
      screened_on: '2026-12-01',
      published_on: '2026-12-01',
      source_url:
        'https://raw.githubusercontent.com/goww7/sp500-shariah-compliance/5db6f3ccd4149516fa50073655ad873e80b3ff87/data/sp500-compliance.csv',
    },
    {
      ticker: 'UNMATCHED',
      name: 'Unmatched Corp',
      methodology: 'Halal Terminal FTSE',
      status: 'Needs review',
      provider_verdict: null,
      provider_record: null,
      screened_on: null,
      published_on: '2026-12-01',
      source_url:
        'https://raw.githubusercontent.com/goww7/sp500-shariah-compliance/5db6f3ccd4149516fa50073655ad873e80b3ff87/data/sp500-compliance.csv',
    },
  ],
};

test('isValidCalendarDate and screeningQuerySchema validate real YYYY-MM-DD dates strictly', () => {
  assert.equal(isValidCalendarDate('2026-12-15'), true);
  assert.equal(isValidCalendarDate('2024-02-29'), true); // Leap year
  assert.equal(isValidCalendarDate('2026-02-29'), false); // Non-leap year
  assert.equal(isValidCalendarDate('2026-02-30'), false);
  assert.equal(isValidCalendarDate('2026-13-01'), false);
  assert.equal(isValidCalendarDate('12/15/2026'), false);
  assert.equal(isValidCalendarDate(''), false);

  assert.equal(screeningQuerySchema.safeParse({}).success, true);
  assert.equal(screeningQuerySchema.safeParse({ as_of: '2026-12-15' }).success, true);
  assert.equal(screeningQuerySchema.safeParse({ as_of: '2026-02-30' }).success, false);
  assert.equal(screeningQuerySchema.safeParse({ as_of: 'bad-date' }).success, false);
});

test('requestHalalTerminalScreening sends Bearer token, fixed AI path, and forwards only as_of', async () => {
  const calls = [];
  const mockHttp = {
    get: async (url, config) => {
      calls.push({ url, config });
      return { data: SAMPLE_AI_SNAPSHOT };
    },
  };

  const result = await requestHalalTerminalScreening(
    { asOf: '2026-12-15' },
    {
      baseUrl: 'http://127.0.0.1:8000/',
      apiKey: 'secret-token-value-at-least-32-chars-long',
      timeoutMs: 9000,
      httpClient: mockHttp,
    }
  );

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `http://127.0.0.1:8000${SCREENING_AI_PATH}`);
  assert.equal(calls[0].config.headers.Authorization, 'Bearer secret-token-value-at-least-32-chars-long');
  assert.deepEqual(calls[0].config.params, { as_of: '2026-12-15' });
  assert.equal(calls[0].config.timeout, 9000);
  assert.equal(result.companies.length, 2);

  // When asOf is omitted, params should be undefined (defaults to current UTC date upstream)
  await requestHalalTerminalScreening(
    {},
    {
      baseUrl: 'http://127.0.0.1:8000',
      apiKey: 'Bearer already-prefixed-token-value-32-chars',
      httpClient: mockHttp,
    }
  );
  assert.equal(calls[1].config.params, undefined);
  assert.equal(calls[1].config.headers.Authorization, 'Bearer already-prefixed-token-value-32-chars');
});

test('getHalalTerminalScreeningService enriches catalog in one lookup and retains unmatched tickers', async () => {
  let dbCalls = 0;
  const mockStockModel = {
    findAll: async () => {
      dbCalls += 1;
      return [
        {
          id: 'aa8e8330-ab85-4fa9-8fdc-b5c255236e15',
          ticker: 'INTC',
          name: 'Intel Corporation Common Stock',
          sector: 'Semiconductors',
        },
      ];
    },
  };

  const result = await getHalalTerminalScreeningService(
    { asOf: '2026-12-15' },
    {
      requestScreening: async () => SAMPLE_AI_SNAPSHOT,
      StockModel: mockStockModel,
    }
  );

  assert.equal(dbCalls, 1, 'Must enrich all companies with exactly one catalog query');
  assert.equal(result.provider, 'Halal Terminal');
  assert.equal(result.methodology, 'Halal Terminal FTSE');
  assert.equal(result.release_state, 'current_month');
  assert.equal(result.companies.length, 2);

  // Matched row uses catalog stock_id, sector, display name, and preserves full provider_record
  assert.equal(result.companies[0].stock_id, 'aa8e8330-ab85-4fa9-8fdc-b5c255236e15');
  assert.equal(result.companies[0].ticker, 'INTC');
  assert.equal(result.companies[0].name, 'Intel Corporation Common Stock');
  assert.equal(result.companies[0].sector, 'Semiconductors');
  assert.equal(result.companies[0].status, 'Compliant');
  assert.equal(result.companies[0].provider_record.name, 'Intel Corporation');
  assert.equal(result.companies[0].provider_record.purification_rate, '1.91');

  // Unmatched row stays in position with null catalog fields and AI-supplied name
  assert.equal(result.companies[1].stock_id, null);
  assert.equal(result.companies[1].sector, null);
  assert.equal(result.companies[1].ticker, 'UNMATCHED');
  assert.equal(result.companies[1].name, 'Unmatched Corp');
  assert.equal(result.companies[1].status, 'Needs review');
  assert.equal(result.companies[1].provider_record, null);
});

test('validateAiScreeningPayload allows unavailable and older_release snapshots cleanly', () => {
  const unavailable = {
    ...SAMPLE_AI_SNAPSHOT,
    published_on: null,
    release_revision: null,
    release_state: 'unavailable',
    source_url: null,
    refresh: {
      status: 'never_checked',
      last_attempted_at: null,
      last_successful_check_at: null,
    },
    companies: [
      {
        ticker: 'AAPL',
        name: 'AAPL',
        methodology: 'Halal Terminal FTSE',
        status: 'Needs review',
        provider_verdict: null,
        provider_record: null,
        screened_on: null,
        published_on: null,
        source_url: null,
      },
    ],
  };

  assert.doesNotThrow(() => validateAiScreeningPayload(unavailable));
  assert.doesNotThrow(() =>
    validateAiScreeningPayload({ ...SAMPLE_AI_SNAPSHOT, release_state: 'older_release' })
  );
});

test('requestHalalTerminalScreening maps upstream 401, 422, 503, timeouts, and malformed payloads to sanitized 503', async () => {
  const cases = [
    { name: '401 auth failure', err: { response: { status: 401, data: { detail: 'Invalid service credentials' } } } },
    { name: '422 upstream validation', err: { response: { status: 422, data: { detail: 'Bad query' } } } },
    { name: '503 upstream unavailable', err: { response: { status: 503, data: { detail: 'sqlite path /var/secret' } } } },
    { name: 'network timeout', err: Object.assign(new Error('timeout of 15000ms exceeded'), { code: 'ECONNABORTED' }) },
  ];

  for (const tc of cases) {
    await assert.rejects(
      () =>
        requestHalalTerminalScreening(
          {},
          {
            baseUrl: 'http://127.0.0.1:8000',
            apiKey: 'secret-token-value-at-least-32-chars-long',
            httpClient: { get: async () => { throw tc.err; } },
          }
        ),
      (error) => {
        assert.equal(error.statusCode, 503, `${tc.name} must return 503`);
        assert.equal(error.message, 'Screening service is temporarily unavailable');
        return true;
      }
    );
  }

  // Malformed payload (missing companies array) -> sanitized 503
  await assert.rejects(
    () =>
      requestHalalTerminalScreening(
        {},
        {
          baseUrl: 'http://127.0.0.1:8000',
          apiKey: 'secret-token-value-at-least-32-chars-long',
          httpClient: { get: async () => ({ data: { broken: true } }) },
        }
      ),
    (error) => error.statusCode === 503 && error.message === 'Screening service is temporarily unavailable'
  );
});
