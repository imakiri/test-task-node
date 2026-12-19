import { readFileSync } from 'node:fs';
import { z } from 'zod';

/** Numeric code of USD by ISO 4217. */
const USD = '840';

/** The database keeps a rate multiplied by 10^8 in a bigint, so it has at most 8 decimal places. */
export const USD_RATE_DECIMAL_PLACES = 8;

export interface CurrencyRate {
  /** Digits after the decimal point by ISO 4217: 2 for USD, 0 for JPY. */
  minorUnitDigits: number;
  /** USD per one unit of the currency, multiplied by 10^8. */
  usdRateE8: bigint;
}

/** By numeric currency code of ISO 4217, as in the events. */
export type CurrencyRates = ReadonlyMap<number, CurrencyRate>;

export const CURRENCY_RATES = Symbol('CURRENCY_RATES');

/** The rate is a decimal string in the file: a JSON number would become a float. */
const currencyRatesSchema = z
  .record(
    z
      .string()
      .regex(/^[1-9]\d{0,2}$/, 'currency must be a numeric ISO 4217 code'),
    z.strictObject({
      minor_unit_digits: z.int().min(0).max(4),
      usd_rate: z
        .string()
        .regex(
          /^\d{1,10}(\.\d{1,8})?$/,
          'rate must be a decimal string, at most 8 decimal places',
        )
        .refine((rate) => /[1-9]/.test(rate), 'rate must be positive'),
    }),
  )
  .refine(
    (rates) => rates[USD]?.usd_rate === '1',
    'rate of 840 (USD) must be "1"',
  );

function parseUsdRateE8(rate: string): bigint {
  const [whole, fraction = ''] = rate.split('.');
  return BigInt(whole + fraction.padEnd(USD_RATE_DECIMAL_PLACES, '0'));
}

export function parseCurrencyRates(json: string): CurrencyRates {
  const rates = currencyRatesSchema.parse(JSON.parse(json));
  return new Map(
    Object.entries(rates).map(([currency, rate]) => [
      Number(currency),
      {
        minorUnitDigits: rate.minor_unit_digits,
        usdRateE8: parseUsdRateE8(rate.usd_rate),
      },
    ]),
  );
}

export function loadCurrencyRates(file: string): CurrencyRates {
  return parseCurrencyRates(readFileSync(file, 'utf8'));
}
