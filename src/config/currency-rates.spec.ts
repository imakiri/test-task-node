import { loadCurrencyRates, parseCurrencyRates } from './currency-rates.js';

const usd = '"840":{"minor_unit_digits":2,"usd_rate":"1"}';

describe('currency rates', () => {
  it('loads the rates file shipped with the project', () => {
    const rates = loadCurrencyRates('config/currency-rates.json');
    expect(rates.get(840)).toEqual({
      minorUnitDigits: 2,
      usdRateE8: 100_000_000n,
    });
    expect(new Set(rates.keys())).toEqual(new Set([398, 417, 826, 840, 978]));
  });

  it('keeps a rate exactly, multiplied by 10^8', () => {
    const rates = parseCurrencyRates(
      '{"840":{"minor_unit_digits":2,"usd_rate":"1"},"398":{"minor_unit_digits":2,"usd_rate":"0.0019"}}',
    );
    expect(rates.get(398)?.usdRateE8).toBe(190_000n);
  });

  it.each([
    ['a rate given as a number', '{"minor_unit_digits":2,"usd_rate":1.08}'],
    ['a zero rate', '{"minor_unit_digits":2,"usd_rate":"0.00"}'],
    ['a negative rate', '{"minor_unit_digits":2,"usd_rate":"-1"}'],
    [
      'a rate with 9 decimal places',
      '{"minor_unit_digits":2,"usd_rate":"1.080000001"}',
    ],
    ['a currency without minor unit digits', '{"usd_rate":"1.08"}'],
  ])('rejects %s', (_name, rate) => {
    expect(() => parseCurrencyRates(`{${usd},"978":${rate}}`)).toThrow();
  });

  it.each(['EUR', '036', '1000'])('rejects the currency code %s', (code) => {
    expect(() =>
      parseCurrencyRates(
        `{${usd},"${code}":{"minor_unit_digits":2,"usd_rate":"1.08"}}`,
      ),
    ).toThrow();
  });

  it('rejects a file without USD', () => {
    expect(() =>
      parseCurrencyRates('{"978":{"minor_unit_digits":2,"usd_rate":"1.08"}}'),
    ).toThrow();
  });
});
