import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { Histogram, Registry } from 'prom-client';
import { DURATION_BUCKETS } from './buckets.js';

/** Measures every request of the API, including those that match no route. */
@Injectable()
export class HttpMetrics implements NestMiddleware {
  private readonly duration: Histogram<'method' | 'route' | 'status'>;

  constructor(registry: Registry) {
    this.duration = new Histogram({
      name: 'tournament_http_request_duration_seconds',
      help: 'Time from receiving a request to sending the response',
      labelNames: ['method', 'route', 'status'],
      buckets: DURATION_BUCKETS,
      registers: [registry],
    });
  }

  use(request: Request, response: Response, next: NextFunction): void {
    const stop = this.duration.startTimer();
    response.on('finish', () => {
      stop({
        method: request.method,
        route: routeOf(request, response),
        status: response.statusCode,
      });
    });
    next();
  }
}

/**
 * The pattern of the route and not the URL: anyone can make up any number of URLs. Files of the
 * /docs page have no route, they are 'other'.
 */
function routeOf(request: Request, response: Response): string {
  if (response.statusCode === 404) return 'not_found';
  return (request.route as { path: string } | undefined)?.path ?? 'other';
}
