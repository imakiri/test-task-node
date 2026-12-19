import { existsSync } from 'node:fs';
import { DataSource } from 'typeorm';
import { databaseEnvSchema } from '../config/env.js';
import { databaseOptions } from './database-options.js';

// Entry point of the TypeORM CLI, which runs outside Nest and its ConfigModule.
if (existsSync('.env')) process.loadEnvFile('.env');

const { DATABASE_URL } = databaseEnvSchema.parse(process.env);

export default new DataSource(databaseOptions(DATABASE_URL));
