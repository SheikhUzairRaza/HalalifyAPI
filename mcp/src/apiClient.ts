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
  compliance?: CompliancePayload | null;
}

export interface ComplianceCheckItem {
  key: string;
  name: string;
  status: 'pass' | 'fail' | 'insufficient_data';
  passed: boolean;
  value: string | number | null;
  limit: string | number | null;
  unit?: string;
}

export interface CompliancePayload {
  is_compliant: boolean;
  status: 'compliant' | 'non_compliant' | 'insufficient_data';
  sector_pass: boolean;
  debt_pass: boolean;
  reason: string;
  verdict_sentence?: string;
  debt_to_assets_used: number | null;
  debt_limit: number | null;
  sector_used: string | null;
  financial_data_date: string | null;
  checked_at: string | null;
  checks?: ComplianceCheckItem[];
}

export interface StockComplianceResponse {
  stock_id: string;
  ticker: string;
  name: string;
  strictness_mode: 'standard' | 'strict';
  financial_data_date: string | null;
  compliance: CompliancePayload | null;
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

  async listAllStocks(mode: 'standard' | 'strict' = 'standard'): Promise<StockSummary[]> {
    const all: StockSummary[] = [];
    let page = 1;
    let totalPages = 1;

    do {
      const res = await this.http.get('/stocks', {
        params: { page, limit: 100, mode },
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

  async getStockCompliance(
    stockId: string,
    mode: 'standard' | 'strict' = 'standard'
  ): Promise<StockComplianceResponse> {
    const res = await this.http.get(`/stocks/${encodeURIComponent(stockId)}/compliance`, {
      params: { mode },
    });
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
