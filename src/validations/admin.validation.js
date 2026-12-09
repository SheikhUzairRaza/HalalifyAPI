import { z } from 'zod';
import { tickerSchema } from './stock.validation.js';

/**
 * Validation schema for triggering market data refresh
 */
export const refreshMarketDataSchema = z
  .object({
    symbols: z
      .union([
        z.array(tickerSchema),
        z.string().trim().transform((val) =>
          val
            .split(',')
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean)
        ),
      ])
      .optional(),
    force: z.boolean().optional().default(false),
  })
  .strict()
  .optional()
  .default({ force: false });

/**
 * Validation schema for triggering fundamentals features refresh
 */
export const refreshFundamentalsSchema = z
  .object({
    symbols: z
      .union([
        z.array(tickerSchema),
        z.string().trim().transform((val) =>
          val
            .split(',')
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean)
        ),
      ])
      .optional(),
    force: z.boolean().optional().default(false),
  })
  .strict()
  .optional()
  .default({ force: false });

/**
 * Validation schema for verified after-close SIP market data sync (universe stocks + SPY)
 */
export const syncVerifiedMarketDataSchema = z
  .object({
    sessions: z.number().int().min(62).max(260).optional().default(65),
    force: z.boolean().optional().default(false),
  })
  .strict()
  .optional()
  .default({ sessions: 65, force: false });

/**
 * Validation schema for compliance run (accepts empty body only)
 */
export const runComplianceSchema = z.object({}).strict().optional().default({});

export default {
  refreshMarketDataSchema,
  refreshFundamentalsSchema,
  syncVerifiedMarketDataSchema,
  runComplianceSchema,
};
