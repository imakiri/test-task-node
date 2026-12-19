import type { INestApplicationContext } from '@nestjs/common';
import { MetricsServer } from '../src/metrics/metrics.server.js';

/** Reads /metrics the way Prometheus does. Keys are series with their labels. */
export async function readMetrics(
  app: INestApplicationContext,
): Promise<Map<string, number>> {
  const { port } = app.get(MetricsServer, { strict: false });
  const response = await fetch(`http://127.0.0.1:${port}/metrics`);
  expect(response.status).toBe(200);
  const lines = (await response.text()).split('\n');
  return new Map(
    lines
      .filter((line) => line && !line.startsWith('#'))
      .map((line) => {
        const end = line.lastIndexOf(' ');
        return [line.slice(0, end), Number(line.slice(end + 1))];
      }),
  );
}
