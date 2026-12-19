import { once } from 'node:events';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { Registry } from 'prom-client';

/**
 * Serves GET /metrics to Prometheus on a port of its own: the worker has no other HTTP, and the
 * public port of the API must not show the metrics.
 */
export class MetricsServer
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(MetricsServer.name);
  private readonly server = createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/metrics') {
      void this.respond(response);
    } else {
      response.writeHead(404).end();
    }
  });

  constructor(
    private readonly registry: Registry,
    private readonly configuredPort: number,
  ) {}

  /** The real port, also when the configured one is 0. */
  get port(): number {
    return (this.server.address() as AddressInfo).port;
  }

  async onApplicationBootstrap(): Promise<void> {
    this.server.listen(this.configuredPort);
    await once(this.server, 'listening');
    this.logger.log(`Metrics are on port ${this.port}`);
  }

  onApplicationShutdown(): void {
    this.server.close();
    this.server.closeAllConnections();
  }

  private async respond(response: ServerResponse): Promise<void> {
    try {
      const body = await this.registry.metrics();
      response
        .writeHead(200, { 'content-type': this.registry.contentType })
        .end(body);
    } catch (error) {
      this.logger.error(`Cannot collect metrics: ${String(error)}`);
      response.writeHead(500).end();
    }
  }
}
