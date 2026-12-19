import { QueryFailedError } from 'typeorm';
import { isTransientError } from './transient-error.js';

const withCode = (code: string): Error =>
  Object.assign(new Error('failed'), { code });

describe('isTransientError', () => {
  it.each(['ECONNREFUSED', '08006', '40001', '40P01', '53300', '57P01'])(
    'retries %s without a limit',
    (code) => {
      expect(isTransientError(withCode(code))).toBe(true);
    },
  );

  it('sees the code of the driver behind a TypeORM error', () => {
    const error = new QueryFailedError('SELECT 1', [], withCode('40P01'));
    expect(isTransientError(error)).toBe(true);
  });

  it('knows connection errors of pg that have no code', () => {
    expect(
      isTransientError(new Error('Connection terminated unexpectedly')),
    ).toBe(true);
  });

  it.each([
    ['a constraint violation', withCode('23514')],
    ['a number out of range', withCode('22003')],
    ['a bug in the code', new TypeError('x is not a function')],
    ['a thrown string', 'ECONNREFUSED'],
  ])('does not take %s for a transient error', (_name, error) => {
    expect(isTransientError(error)).toBe(false);
  });
});
