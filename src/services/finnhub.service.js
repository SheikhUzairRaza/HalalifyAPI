import axios from 'axios';
import { ApiError } from '../utils/index.js';
import { env } from '../config/env.js';

/**
 * Fetch company profile from Finnhub API and extract sector/industry and logo URL
 * @param {string} ticker - Stock symbol (e.g. 'AAPL')
 * @returns {Promise<{ sector: string | null, logoUrl: string | null, raw: object | null }>}
 */
export const getFinnhubSector = async (ticker) => {
  const apiKey = env.finnhub.apiKey;

  if (!apiKey) {
    console.warn('FINNHUB_API_KEY is not configured in environment variables.');
    return { sector: null, logoUrl: null, raw: null };
  }

  const url = `${env.finnhub.baseUrl}/stock/profile2`;

  try {
    const response = await axios.get(url, {
      params: { symbol: ticker },
      headers: {
        'X-Finnhub-Token': apiKey,
        accept: 'application/json',
      },
    });

    const data = response.data;

    // Finnhub returns sector/industry under finnhubIndustry or sector, and logo URL under logo
    const sector = data?.finnhubIndustry || data?.sector || data?.industry || null;
    const logoUrl =
      typeof data?.logo === 'string' && data.logo.trim().length > 0 ? data.logo.trim() : null;

    return {
      sector,
      logoUrl,
      raw: data,
    };
  } catch (error) {
    console.warn(`Failed to communicate with Finnhub API for symbol '${ticker}': ${error.message}`);
    return { sector: null, logoUrl: null, raw: null };
  }
};

/**
 * Fetch fundamental financial metrics and series from Finnhub API
 * @param {string} ticker - Stock symbol (e.g. 'AAPL')
 * @returns {Promise<{ metric: object|null, series: object|null }|null>}
 */
export const getFinnhubMetrics = async (ticker) => {
  const apiKey = env.finnhub.apiKey;

  if (!apiKey) {
    console.warn('FINNHUB_API_KEY is not configured in environment variables.');
    return null;
  }

  const url = `${env.finnhub.baseUrl}/stock/metric`;

  try {
    const response = await axios.get(url, {
      params: {
        symbol: ticker,
        metric: 'all',
      },
      headers: {
        'X-Finnhub-Token': apiKey,
        accept: 'application/json',
      },
    });

    if (!response.data || !response.data.metric) {
      return null;
    }

    return {
      metric: response.data.metric,
      series: response.data.series || null,
    };
  } catch (error) {
    console.warn(`Failed to fetch Finnhub metrics for '${ticker}': ${error.message}`);
    return null;
  }
};

export default {
  getFinnhubSector,
  getFinnhubMetrics,
};
