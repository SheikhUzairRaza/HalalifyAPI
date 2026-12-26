import axios from 'axios';
import { Op } from 'sequelize';
import { Stock } from '../models/index.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/index.js';

export const SCREENING_AI_PATH = '/fyp/screening/halal-terminal';
export const VALID_RELEASE_STATES = new Set(['current_month', 'older_release', 'unavailable']);
export const VALID_REFRESH_STATUSES = new Set(['never_checked', 'checking', 'checked', 'failed']);
export const VALID_COMPANY_STATUSES = new Set(['Compliant', 'Non-compliant', 'Needs review']);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SANITIZED_UNAVAILABLE_MESSAGE = 'Screening service is temporarily unavailable';

/**
 * Strictly validates that `value` is a real YYYY-MM-DD calendar date
 * (rejects non-existent dates such as 2026-02-30 or 2026-13-01).
 */
export const isValidCalendarDate = (value) => {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
};

const isStringOrNull = (v) => v === null || typeof v === 'string';
const isObjectOrNull = (v) => v === null || (typeof v === 'object' && !Array.isArray(v));

/**
 * Validates the upstream HalalifyAI screening snapshot payload shape before
 * catalog enrichment so malformed upstream payloads never leak to browsers.
 */
export const validateAiScreeningPayload = (payload) => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Upstream screening payload is not an object');
  }

  if (typeof payload.as_of !== 'string' || !isValidCalendarDate(payload.as_of)) {
    throw new Error('Upstream screening payload missing valid as_of date');
  }
  if (typeof payload.provider !== 'string' || !payload.provider.trim()) {
    throw new Error('Upstream screening payload missing provider');
  }
  if (typeof payload.methodology !== 'string' || !payload.methodology.trim()) {
    throw new Error('Upstream screening payload missing methodology');
  }
  if (!isStringOrNull(payload.published_on)) {
    throw new Error('Upstream screening payload has invalid published_on');
  }
  if (!isStringOrNull(payload.release_revision)) {
    throw new Error('Upstream screening payload has invalid release_revision');
  }
  if (!VALID_RELEASE_STATES.has(payload.release_state)) {
    throw new Error(`Upstream screening payload has invalid release_state: ${payload.release_state}`);
  }
  if (!isStringOrNull(payload.source_url)) {
    throw new Error('Upstream screening payload has invalid source_url');
  }
  if (
    typeof payload.provider_url !== 'string' ||
    typeof payload.dataset_url !== 'string' ||
    typeof payload.license_url !== 'string'
  ) {
    throw new Error('Upstream screening payload missing attribution URLs');
  }

  const refresh = payload.refresh;
  if (
    !refresh ||
    typeof refresh !== 'object' ||
    Array.isArray(refresh) ||
    !VALID_REFRESH_STATUSES.has(refresh.status) ||
    !isStringOrNull(refresh.last_attempted_at) ||
    !isStringOrNull(refresh.last_successful_check_at)
  ) {
    throw new Error('Upstream screening payload has invalid refresh metadata');
  }

  if (!Array.isArray(payload.companies)) {
    throw new Error('Upstream screening payload missing companies array');
  }

  for (let i = 0; i < payload.companies.length; i += 1) {
    const company = payload.companies[i];
    if (!company || typeof company !== 'object' || Array.isArray(company)) {
      throw new Error(`Upstream company row at index ${i} is not an object`);
    }
    if (typeof company.ticker !== 'string' || !company.ticker.trim()) {
      throw new Error(`Upstream company row at index ${i} missing ticker`);
    }
    if (typeof company.name !== 'string') {
      throw new Error(`Upstream company row ${company.ticker} has invalid name`);
    }
    if (typeof company.methodology !== 'string') {
      throw new Error(`Upstream company row ${company.ticker} missing methodology`);
    }
    if (!VALID_COMPANY_STATUSES.has(company.status)) {
      throw new Error(`Upstream company row ${company.ticker} has invalid status: ${company.status}`);
    }
    if (!isStringOrNull(company.provider_verdict)) {
      throw new Error(`Upstream company row ${company.ticker} has invalid provider_verdict`);
    }
    if (!isObjectOrNull(company.provider_record)) {
      throw new Error(`Upstream company row ${company.ticker} has invalid provider_record`);
    }
    if (
      !isStringOrNull(company.screened_on) ||
      !isStringOrNull(company.published_on) ||
      !isStringOrNull(company.source_url)
    ) {
      throw new Error(`Upstream company row ${company.ticker} has invalid date/source fields`);
    }
  }

  return payload;
};

/**
 * Calls HalalifyAI GET /fyp/screening/halal-terminal with the server-side bearer token.
 * Logs concise metadata on failure without ever logging tokens or leaking upstream bodies.
 */
export const requestHalalTerminalScreening = async ({ asOf } = {}, clientOptions = {}) => {
  const baseUrl = (clientOptions.baseUrl || env.ai.baseUrl || '').replace(/\/+$/, '');
  const timeoutMs = clientOptions.timeoutMs || env.ai.timeoutMs || 15000;
  const apiKey = clientOptions.apiKey !== undefined ? clientOptions.apiKey : env.ai.apiKey;
  const httpClient = clientOptions.httpClient || axios;

  if (!baseUrl) {
    console.error('[SCREENING] AI service base URL is not configured');
    throw new ApiError(503, SANITIZED_UNAVAILABLE_MESSAGE, [], 'SCREENING_SERVICE_UNAVAILABLE');
  }

  const headers = {
    Accept: 'application/json',
  };

  if (apiKey) {
    const cleanToken = String(apiKey).trim();
    headers.Authorization = cleanToken.toLowerCase().startsWith('bearer ')
      ? cleanToken
      : `Bearer ${cleanToken}`;
  }

  const url = `${baseUrl}${SCREENING_AI_PATH}`;
  const params = asOf ? { as_of: asOf } : undefined;
  const startedAt = Date.now();

  try {
    const response = await httpClient.get(url, {
      headers,
      params,
      timeout: timeoutMs,
    });

    const validated = validateAiScreeningPayload(response.data);
    const latencyMs = Date.now() - startedAt;

    console.log(
      `[SCREENING] ok as_of=${validated.as_of} release_state=${validated.release_state} published_on=${validated.published_on || 'null'} count=${validated.companies.length} latency_ms=${latencyMs}`
    );

    return validated;
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const status = err?.response?.status;

    if (status === 401) {
      console.error(
        `[SCREENING] Upstream AI authentication failed (status=401, latency_ms=${latencyMs}). Verify AI_INTERNAL_SERVICE_TOKEN.`
      );
    } else if (status === 422) {
      console.error(
        `[SCREENING] Upstream AI rejected screening request (status=422, as_of=${asOf || 'today'}, latency_ms=${latencyMs})`
      );
    } else if (status) {
      console.error(
        `[SCREENING] Upstream AI error (status=${status}, latency_ms=${latencyMs})`
      );
    } else {
      console.error(
        `[SCREENING] Upstream AI request failed (code=${err?.code || 'INVALID_OR_UNREACHABLE'}, reason=${err?.message || 'unknown'}, latency_ms=${latencyMs})`
      );
    }

    throw new ApiError(503, SANITIZED_UNAVAILABLE_MESSAGE, [], 'SCREENING_SERVICE_UNAVAILABLE');
  }
};

/**
 * Enriches the validated AI screening snapshot with HalalifyAPI catalog metadata
 * (`stock_id`, `sector`, and catalog display `name`) using ONE lookup by ticker.
 * Preserves exact AI ordering, every AI field, full `provider_record`, and keeps
 * unmatched rows with `null` for missing catalog fields.
 */
export const enrichScreeningWithCatalog = (aiSnapshot, stockCatalogByTicker) => {
  const companies = aiSnapshot.companies.map((company) => {
    const normalizedTicker = String(company.ticker).trim().toUpperCase();
    const catalog = stockCatalogByTicker.get(normalizedTicker) || null;
    const catalogName =
      typeof catalog?.name === 'string' && catalog.name.trim() ? catalog.name.trim() : null;

    return {
      stock_id: catalog?.id ?? null,
      ticker: normalizedTicker,
      name: catalogName || company.name,
      sector: catalog?.sector ?? null,
      methodology: company.methodology,
      status: company.status,
      provider_verdict: company.provider_verdict,
      provider_record: company.provider_record,
      screened_on: company.screened_on,
      published_on: company.published_on,
      source_url: company.source_url,
    };
  });

  return {
    as_of: aiSnapshot.as_of,
    provider: aiSnapshot.provider,
    methodology: aiSnapshot.methodology,
    published_on: aiSnapshot.published_on,
    release_revision: aiSnapshot.release_revision,
    release_state: aiSnapshot.release_state,
    source_url: aiSnapshot.source_url,
    provider_url: aiSnapshot.provider_url,
    dataset_url: aiSnapshot.dataset_url,
    license_url: aiSnapshot.license_url,
    refresh: {
      status: aiSnapshot.refresh.status,
      last_attempted_at: aiSnapshot.refresh.last_attempted_at,
      last_successful_check_at: aiSnapshot.refresh.last_successful_check_at,
    },
    companies,
  };
};

/**
 * End-to-end orchestration for GET /api/v1/screening:
 * 1. Request validated Halal Terminal FTSE snapshot from HalalifyAI
 * 2. Look up matching stocks in MySQL in a single batched query
 * 3. Return enriched snapshot ready for ApiResponse
 */
export const getHalalTerminalScreeningService = async ({ asOf } = {}, deps = {}) => {
  const requestFn = deps.requestScreening || requestHalalTerminalScreening;
  const StockModel = deps.StockModel || Stock;

  const aiSnapshot = await requestFn({ asOf }, deps.clientOptions);

  const uniqueTickers = [
    ...new Set(aiSnapshot.companies.map((c) => String(c.ticker).trim().toUpperCase())),
  ];

  const catalogByTicker = new Map();
  if (uniqueTickers.length > 0) {
    const catalogRows = await StockModel.findAll({
      where: {
        ticker: {
          [Op.in]: uniqueTickers,
        },
      },
      attributes: ['id', 'ticker', 'name', 'sector'],
    });

    for (const row of catalogRows) {
      const key = String(row.ticker || '').trim().toUpperCase();
      if (key) {
        catalogByTicker.set(key, {
          id: row.id ?? null,
          ticker: key,
          name: row.name ?? null,
          sector: row.sector ?? null,
        });
      }
    }
  }

  return enrichScreeningWithCatalog(aiSnapshot, catalogByTicker);
};

export default {
  SCREENING_AI_PATH,
  isValidCalendarDate,
  validateAiScreeningPayload,
  requestHalalTerminalScreening,
  enrichScreeningWithCatalog,
  getHalalTerminalScreeningService,
};
