import axios, { AxiosInstance } from 'axios';

export interface StockSummary {
  id: string;
  ticker: string;
  name: string;
  sector: string | null;
  exchange: string | null;
  logo_url?: string | null;
  latest_price?: {
    date?: string;
    close?: number | string;
  } | null;
}

export interface ScreeningProviderRecord {
  ftse?: string | null;
  aaoifi?: string | null;
  djim?: string | null;
  msci?: string | null;
  sp?: string | null;
  status_aaoifi?: string | null;
  status_djim?: string | null;
  status_ftse?: string | null;
  status_msci?: string | null;
  status_sp?: string | null;
  overall_status?: string | null;
  purification_rate?: number | string | null;
  [key: string]: unknown;
}

export interface ScreeningCompany {
  stock_id: string | null;
  ticker: string;
  name: string;
  sector: string | null;
  methodology: string;
  status: 'Compliant' | 'Non-compliant' | 'Needs review';
  provider_verdict: string | null;
  provider_record: ScreeningProviderRecord | null;
  screened_on: string | null;
  published_on: string | null;
  source_url: string | null;
}

export interface ScreeningSnapshotResponse {
  as_of: string;
  provider: string;
  methodology: string;
  published_on: string | null;
  release_revision: string | null;
  release_state: 'current_month' | 'older_release' | 'unavailable';
  source_url: string | null;
  provider_url: string;
  dataset_url: string;
  license_url: string;
  refresh: {
    status: 'never_checked' | 'checking' | 'checked' | 'failed';
    last_attempted_at: string | null;
    last_successful_check_at: string | null;
  };
  companies: ScreeningCompany[];
}

export interface LatestPredictionsResponse {
  as_of_session: string;
  data_cutoff?: string;
  horizon_trading_sessions?: number;
  validation_label?: string;
  predictions: Array<{
    stock_id: string;
    ticker: string;
    name: string;
    sector?: string | null;
    return_class: string;
    return_rank: number;
    risk_class: string;
  }>;
}

export interface WatchlistResponse {
  count: number;
  stock_ids: string[];
  items: Array<{
    id: string;
    stock_id: string;
    created_at: string;
    stock: StockSummary;
  }>;
}

export interface AlertsResponse {
  unread_count: number;
  has_watchlist: boolean;
  alerts: Array<{
    id: string;
    is_read: boolean;
    created_at: string;
    stock: {
      id: string;
      ticker: string;
      name: string;
      short_name?: string;
      sector?: string | null;
    } | null;
    change: {
      change_type: string;
      severity: string;
      previous_verdict: string | null;
      current_verdict: string;
      check_key: string | null;
      previous_value: string | null;
      current_value: string | null;
      limit_value: string | null;
      headline: string;
      detail_text: string;
      factual_summary: string;
      financial_data_date: string | null;
      detected_at: string;
    } | null;
  }>;
}

export class HalalifyRestClient {
  private readonly http: AxiosInstance;

  constructor(baseUrl: string, timeoutMs = 15_000) {
    this.http = axios.create({
      baseURL: baseUrl.replace(/\/+$/, ''),
      timeout: timeoutMs,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
    });
  }

  async searchStocks(query: string, limit = 20): Promise<StockSummary[]> {
    const res = await this.http.get('/stocks', {
      params: { search: query, limit },
    });
    return Array.isArray(res.data?.data?.stocks) ? res.data.data.stocks : [];
  }

  async listAllStocks(): Promise<StockSummary[]> {
    const all: StockSummary[] = [];
    let page = 1;
    let totalPages = 1;

    do {
      const res = await this.http.get('/stocks', {
        params: { page, limit: 100 },
      });
      const batch: StockSummary[] = Array.isArray(res.data?.data?.stocks)
        ? res.data.data.stocks
        : [];
      all.push(...batch);
      totalPages = Number(res.data?.data?.pagination?.totalPages) || 1;
      page += 1;
    } while (page <= totalPages && page <= 5);

    return all;
  }

  async findStockByTicker(ticker: string): Promise<StockSummary | null> {
    const target = ticker.trim().toUpperCase();
    if (!target) return null;
    const matches = await this.searchStocks(target, 25);
    const exact = matches.find((s) => String(s.ticker || '').trim().toUpperCase() === target);
    return exact || null;
  }

  async getPublicScreening(): Promise<ScreeningSnapshotResponse> {
    const res = await this.http.get('/screening/public');
    return res.data?.data;
  }

  async getLatestPredictions(): Promise<LatestPredictionsResponse> {
    const res = await this.http.get('/predictions/latest');
    return res.data?.data;
  }

  async getMyWatchlist(accessToken: string): Promise<WatchlistResponse> {
    const res = await this.http.get('/watchlist', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    return res.data?.data;
  }

  async getComplianceAlerts(accessToken: string, limit = 50): Promise<AlertsResponse> {
    const res = await this.http.get('/alerts', {
      params: { limit },
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    return res.data?.data;
  }

  async login(email: string, password: string): Promise<{
    accessToken: string;
    refreshToken: string;
    user: { id: string; name: string; email: string };
  }> {
    const res = await this.http.post('/auth/login', { email, password });
    return res.data?.data;
  }

  async refreshToken(refreshToken: string): Promise<{
    accessToken: string;
    refreshToken: string;
  }> {
    const res = await this.http.post('/auth/refresh-token', { refreshToken });
    return res.data?.data;
  }
}
