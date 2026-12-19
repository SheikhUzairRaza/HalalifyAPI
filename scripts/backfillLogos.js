import 'dotenv/config';
import { sequelize } from '../src/config/db.js';
import { Stock } from '../src/models/index.js';
import { getFinnhubSector } from '../src/services/finnhub.service.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const backfillLogos = async () => {
  const force = process.argv.includes('--force');
  console.log('====================================================');
  console.log(`Starting Stock Logo Backfill${force ? ' (force)' : ''}`);
  console.log('====================================================\n');

  let updatedCount = 0;
  let skippedCount = 0;
  let missingCount = 0;

  try {
    await sequelize.authenticate();
    console.log('✅ Connected to MySQL database.\n');

    const stocks = await Stock.findAll({
      order: [['ticker', 'ASC']],
    });

    for (let i = 0; i < stocks.length; i++) {
      const stock = stocks[i];
      const progress = `[${i + 1}/${stocks.length}]`;

      if (!force && stock.logo_url) {
        console.log(`${progress} ⏭️  SKIPPED: ${stock.ticker} already has logo_url`);
        skippedCount++;
        continue;
      }

      const { sector, logoUrl } = await getFinnhubSector(stock.ticker);

      if (logoUrl || (!stock.sector && sector)) {
        if (logoUrl) stock.logo_url = logoUrl;
        if (!stock.sector && sector) stock.sector = sector;
        await stock.save();
        console.log(`${progress} ✅ UPDATED: ${stock.ticker} -> ${logoUrl || '(sector only)'}`);
        updatedCount++;
      } else {
        console.log(`${progress} ⚠️  NO LOGO: ${stock.ticker} (Finnhub returned empty logo)`);
        missingCount++;
      }

      // Respect Finnhub free-tier rate limit (60 req/min)
      if (i < stocks.length - 1) {
        await sleep(1150);
      }
    }

    console.log('\n====================================================');
    console.log('Stock Logo Backfill Summary');
    console.log('====================================================');
    console.log(`Total Stocks : ${stocks.length}`);
    console.log(`Updated      : ${updatedCount}`);
    console.log(`Skipped      : ${skippedCount}`);
    console.log(`No Logo      : ${missingCount}`);
    console.log('====================================================');
  } catch (err) {
    console.error('❌ Logo backfill failed:', err.message);
    process.exitCode = 1;
  } finally {
    await sequelize.close().catch(() => {});
  }
};

backfillLogos();
