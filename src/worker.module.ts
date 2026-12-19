import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { BetsModule } from './bets/bets.module.js';
import { workerEnvSchema } from './config/env.js';
import { DatabaseModule } from './database/database.module.js';
import { MetricsModule } from './metrics/metrics.module.js';

/** Root module of the worker process: bet events from the queue to the database. Its only HTTP is /metrics. */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validationSchema: workerEnvSchema }),
    DatabaseModule,
    MetricsModule.forPortVariable('WORKER_METRICS_PORT'),
    BetsModule,
  ],
})
export class WorkerModule {}
