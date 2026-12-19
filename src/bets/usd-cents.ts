import {
  type CurrencyRate,
  USD_RATE_DECIMAL_PLACES,
} from '../config/currency-rates.js';

const US_CENTS_PER_DOLLAR = 100n;

/** Converts an amount in minor units of a currency to US cents and drops the part below a cent. */
export function toUsdCents(amount: bigint, rate: CurrencyRate): bigint {
  const scale = 10n ** BigInt(rate.minorUnitDigits + USD_RATE_DECIMAL_PLACES);
  return (amount * rate.usdRateE8 * US_CENTS_PER_DOLLAR) / scale;
}
