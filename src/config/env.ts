import { z } from 'zod';

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3100),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  RABBITMQ_URL: z.url({ protocol: /^amqps?$/ }),
  // 0 takes any free port, for the tests.
  API_METRICS_PORT: z.coerce.number().int().min(0).max(65535).default(9464),
  WORKER_METRICS_PORT: z.coerce.number().int().min(0).max(65535).default(9465),
  CURRENCY_RATES_FILE: z.string().min(1).default('config/currency-rates.json'),
});

// Every process validates only the variables it uses.
export const databaseEnvSchema = envSchema.pick({ DATABASE_URL: true });
export const rabbitmqEnvSchema = envSchema.pick({ RABBITMQ_URL: true });
export const apiEnvSchema = envSchema.pick({
  PORT: true,
  DATABASE_URL: true,
  API_METRICS_PORT: true,
});
export const workerEnvSchema = envSchema.pick({
  DATABASE_URL: true,
  RABBITMQ_URL: true,
  WORKER_METRICS_PORT: true,
  CURRENCY_RATES_FILE: true,
});

export type DatabaseEnv = z.infer<typeof databaseEnvSchema>;
export type ApiEnv = z.infer<typeof apiEnvSchema>;
export type WorkerEnv = z.infer<typeof workerEnvSchema>;
export type MetricsPortVariable = 'API_METRICS_PORT' | 'WORKER_METRICS_PORT';
