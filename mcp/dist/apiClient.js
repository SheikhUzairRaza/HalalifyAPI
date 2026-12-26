import axios from 'axios';
export class HalalifyRestClient {
    http;
    constructor(baseUrl, timeoutMs = 15_000) {
        this.http = axios.create({
            baseURL: baseUrl.replace(/\/+$/, ''),
            timeout: timeoutMs,
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
            },
        });
    }
    async searchStocks(query, limit = 20) {
        const res = await this.http.get('/stocks', {
            params: { search: query, limit },
        });
        return Array.isArray(res.data?.data?.stocks) ? res.data.data.stocks : [];
    }
    async listAllStocks(mode = 'standard') {
        const all = [];
        let page = 1;
        let totalPages = 1;
        do {
            const res = await this.http.get('/stocks', {
                params: { page, limit: 100, mode },
            });
            const batch = Array.isArray(res.data?.data?.stocks)
                ? res.data.data.stocks
                : [];
            all.push(...batch);
            totalPages = Number(res.data?.data?.pagination?.totalPages) || 1;
            page += 1;
        } while (page <= totalPages && page <= 5);
        return all;
    }
    async findStockByTicker(ticker) {
        const target = ticker.trim().toUpperCase();
        if (!target)
            return null;
        const matches = await this.searchStocks(target, 25);
        const exact = matches.find((s) => String(s.ticker || '').trim().toUpperCase() === target);
        return exact || null;
    }
    async getStockCompliance(stockId, mode = 'standard') {
        const res = await this.http.get(`/stocks/${encodeURIComponent(stockId)}/compliance`, {
            params: { mode },
        });
        return res.data?.data;
    }
    async getLatestPredictions() {
        const res = await this.http.get('/predictions/latest');
        return res.data?.data;
    }
    async getMyWatchlist(accessToken) {
        const res = await this.http.get('/watchlist', {
            headers: { Authorization: `Bearer ${accessToken}` },
        });
        return res.data?.data;
    }
    async getComplianceAlerts(accessToken, limit = 50) {
        const res = await this.http.get('/alerts', {
            params: { limit },
            headers: { Authorization: `Bearer ${accessToken}` },
        });
        return res.data?.data;
    }
    async login(email, password) {
        const res = await this.http.post('/auth/login', { email, password });
        return res.data?.data;
    }
    async refreshToken(refreshToken) {
        const res = await this.http.post('/auth/refresh-token', { refreshToken });
        return res.data?.data;
    }
}
