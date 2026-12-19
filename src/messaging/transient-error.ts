/** SQLSTATE codes and classes (two characters) that go away without a change in code or data. */
const TRANSIENT_SQLSTATES = [
  '08', // connection exception
  '25006', // read-only transaction: the server is a standby during a failover
  '40', // serialization failure, deadlock
  '53', // insufficient resources: too many connections, disk full
  '55P03', // lock not available
  '57', // operator intervention: shutdown, startup, cancelled query
];

const TRANSIENT_NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EPIPE',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
]);

/** Connection errors that pg and pg-pool report without a code. */
const TRANSIENT_PG_MESSAGES =
  /^(Connection terminated|timeout exceeded when trying to connect|Client has encountered a connection error|Client was closed and is not queryable)/;

/** For a failure of the environment that has no code to tell it by. */
export class TransientError extends Error {}

/** Tells a failure of the environment, which is retried without a limit, from a bug. */
export function isTransientError(error: unknown): boolean {
  if (error instanceof TransientError) return true;
  if (!(error instanceof Error)) return false;
  const { code } = error as NodeJS.ErrnoException;
  if (typeof code === 'string') {
    if (TRANSIENT_NETWORK_CODES.has(code)) return true;
    // A SQLSTATE always has five characters.
    return (
      code.length === 5 &&
      TRANSIENT_SQLSTATES.some((state) => code.startsWith(state))
    );
  }
  return TRANSIENT_PG_MESSAGES.test(error.message);
}
