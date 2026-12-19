import { RabbitMQModule } from '@golevelup/nestjs-rabbitmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { WorkerEnv } from '../config/env.js';
import { BATCH_MAX_SIZE } from './batch-collector.js';
import { RetryPause } from './retry-pause.js';
import { topology } from './topology.js';

/**
 * Messages of one queue the worker holds at once, also while they wait for a retry. Room for three
 * batches: the next ones are gathered while the first is being saved. See DECISIONS.md, 29.
 */
const PREFETCH_COUNT = 3 * BATCH_MAX_SIZE;

/** Connects to RabbitMQ and declares the topology on startup. */
@Module({
  imports: [
    RabbitMQModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<WorkerEnv, true>) => ({
        uri: config.get('RABBITMQ_URL', { infer: true }),
        connectionInitOptions: { wait: true, timeout: 10_000 },
        prefetchCount: PREFETCH_COUNT,
        // The broker cancels a consumer when its queue is deleted or an ack takes too long.
        recoverFromBrokerCancellation: true,
        ...topology,
      }),
    }),
  ],
  providers: [RetryPause],
  exports: [RabbitMQModule, RetryPause],
})
export class MessagingModule {}
