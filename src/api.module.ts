import {
  type MiddlewareConsumer,
  Module,
  type NestModule,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { apiEnvSchema } from './config/env.js';
import { DatabaseModule } from './database/database.module.js';
import { LeaderboardModule } from './leaderboard/leaderboard.module.js';
import { HttpMetrics } from './metrics/http.metrics.js';
import { MetricsModule } from './metrics/metrics.module.js';

/** Root module of the API process: HTTP requests to the database. No RabbitMQ here. */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validationSchema: apiEnvSchema }),
    DatabaseModule,
    MetricsModule.forPortVariable('API_METRICS_PORT'),
    LeaderboardModule,
  ],
})
export class ApiModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(HttpMetrics).forRoutes('{*path}');
  }
}
