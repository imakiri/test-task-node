import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module.js';

// The open RabbitMQ connection keeps the process running.
const worker = await NestFactory.createApplicationContext(WorkerModule);
worker.enableShutdownHooks();
