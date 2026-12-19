import { existsSync } from 'node:fs';
import { DataSource } from 'typeorm';
import { loadCurrencyRates } from '../config/currency-rates.js';
import { workerEnvSchema } from '../config/env.js';
import { checkTotals } from '../players/totals-check.js';

// Compares player_stats with the events in bets. May run next to a working service.
if (existsSync('.env')) process.loadEnvFile('.env');
const { DATABASE_URL, CURRENCY_RATES_FILE } = workerEnvSchema
  .pick({ DATABASE_URL: true, CURRENCY_RATES_FILE: true })
  .parse(process.env);

const database = new DataSource({ type: 'postgres', url: DATABASE_URL });
await database.initialize();
try {
  const { violations, notCountedYet } = await checkTotals(
    database,
    loadCurrencyRates(CURRENCY_RATES_FILE),
  );
  console.table(violations);
  console.log(`Events saved but not counted yet: ${notCountedYet}`);
  if (Object.values(violations).some((count) => count > 0)) {
    process.exitCode = 1;
  }
} finally {
  await database.destroy();
}
