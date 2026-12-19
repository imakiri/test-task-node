import { toUsdCents } from './usd-cents.js';

const usd = { minorUnitDigits: 2, usdRateE8: 100_000_000n };
const eur = { minorUnitDigits: 2, usdRateE8: 108_000_000n };
const jpy = { minorUnitDigits: 0, usdRateE8: 650_000n };
const kzt = { minorUnitDigits: 2, usdRateE8: 190_000n };

describe('toUsdCents', () => {
  it.each([
    ['9.99 USD', 999n, usd, 999n],
    ['12.50 EUR', 1250n, eur, 1350n],
    ['1000 JPY, a currency without minor units', 1000n, jpy, 650n],
    ['9.99 KZT, 1.8981 cents', 999n, kzt, 1n],
    ['a loss of 9.99 KZT', -999n, kzt, -1n],
    ['nothing', 0n, eur, 0n],
    [
      'an amount above the precision of a float',
      9_007_199_254_740_993n,
      usd,
      9_007_199_254_740_993n,
    ],
  ])('converts %s', (_name, amount, rate, cents) => {
    expect(toUsdCents(amount, rate)).toBe(cents);
  });
});
