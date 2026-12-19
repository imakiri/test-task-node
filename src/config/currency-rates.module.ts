import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CURRENCY_RATES, loadCurrencyRates } from './currency-rates.js';
import type { WorkerEnv } from './env.js';

/** Loads the rates on startup, so a broken rates file stops the worker from starting. */
@Module({
  providers: [
    {
      provide: CURRENCY_RATES,
      inject: [ConfigService],
      useFactory: (config: ConfigService<WorkerEnv, true>) =>
        loadCurrencyRates(config.get('CURRENCY_RATES_FILE', { infer: true })),
    },
  ],
  exports: [CURRENCY_RATES],
})
export class CurrencyRatesModule {}
