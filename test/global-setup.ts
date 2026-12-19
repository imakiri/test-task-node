import { existsSync } from 'node:fs';
import { DataSource } from 'typeorm';
import { databaseEnvSchema, rabbitmqEnvSchema } from '../src/config/env.js';
import { databaseOptions } from '../src/database/database-options.js';

const NAME = 'tournament_test';

/**
 * Gives the tests their own database and RabbitMQ virtual host on the servers from
 * docker-compose.yml, both new on every run, so they never touch the data of development.
 */
export default async function setup(): Promise<void> {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const { DATABASE_URL } = databaseEnvSchema.parse(process.env);
  const { RABBITMQ_URL } = rabbitmqEnvSchema.parse(process.env);
  // The usual ports may be taken by running containers.
  process.env.API_METRICS_PORT = '0';
  process.env.WORKER_METRICS_PORT = '0';
  process.env.DATABASE_URL = await createDatabase(DATABASE_URL);
  process.env.RABBITMQ_URL = await createVirtualHost(RABBITMQ_URL);
}

async function createDatabase(serverUrl: string): Promise<string> {
  const server = new DataSource({ type: 'postgres', url: serverUrl });
  await server.initialize();
  await server.query(`DROP DATABASE IF EXISTS ${NAME} WITH (FORCE)`);
  await server.query(`CREATE DATABASE ${NAME}`);
  await server.destroy();

  const url = new URL(serverUrl);
  url.pathname = NAME;
  const database = new DataSource(databaseOptions(url.href));
  await database.initialize();
  await database.runMigrations();
  await database.destroy();
  return url.href;
}

async function createVirtualHost(serverUrl: string): Promise<string> {
  const url = new URL(serverUrl);
  const management =
    process.env.RABBITMQ_MANAGEMENT_URL ?? `http://${url.hostname}:15672`;
  const credentials = `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`;
  const request = async (method: string, path: string, body?: object) => {
    const response = await fetch(`${management}/api/${path}`, {
      method,
      headers: {
        authorization: `Basic ${Buffer.from(credentials).toString('base64')}`,
        'content-type': 'application/json',
      },
      body: body && JSON.stringify(body),
    });
    if (!response.ok && !(method === 'DELETE' && response.status === 404)) {
      throw new Error(`${method} ${path}: ${response.status}`);
    }
  };
  await request('DELETE', `vhosts/${NAME}`);
  await request('PUT', `vhosts/${NAME}`);
  await request('PUT', `permissions/${NAME}/${url.username}`, {
    configure: '.*',
    write: '.*',
    read: '.*',
  });
  url.pathname = NAME;
  return url.href;
}
