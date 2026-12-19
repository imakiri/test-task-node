import { type DynamicModule, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { collectDefaultMetrics, Registry } from 'prom-client';
import type { MetricsPortVariable } from '../config/env.js';
import { MetricsServer } from './metrics.server.js';

/** Registry of the process and the port it is read from. The port differs between processes. */
@Module({})
export class MetricsModule {
  static forPortVariable(variable: MetricsPortVariable): DynamicModule {
    return {
      module: MetricsModule,
      global: true,
      providers: [
        {
          provide: Registry,
          useFactory: () => {
            const registry = new Registry();
            collectDefaultMetrics({ register: registry });
            return registry;
          },
        },
        {
          provide: MetricsServer,
          inject: [Registry, ConfigService],
          useFactory: (registry: Registry, config: ConfigService) =>
            new MetricsServer(registry, config.getOrThrow<number>(variable)),
        },
      ],
      exports: [Registry],
    };
  }
}
