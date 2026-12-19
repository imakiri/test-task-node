import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { ApiModule } from './api.module.js';
import type { ApiEnv } from './config/env.js';
import { setupOpenApi } from './openapi.js';

const app = await NestFactory.create(ApiModule);
app.enableShutdownHooks();
setupOpenApi(app);
const config = app.get<ConfigService<ApiEnv, true>>(ConfigService);
await app.listen(config.get('PORT', { infer: true }));
