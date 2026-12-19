import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { DataSource } from 'typeorm';
import { ApiModule } from '../src/api.module.js';
import type { Leaderboard } from '../src/leaderboard/leaderboard.dto.js';
import { setupOpenApi } from '../src/openapi.js';
import { readMetrics } from './read-metrics.js';

// Needs PostgreSQL and RabbitMQ from docker-compose.yml, see global-setup.ts.
describe('GET /leaderboard (e2e)', () => {
  let app: INestApplication<App>;
  let database: DataSource;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ApiModule],
    }).compile();
    app = moduleRef.createNestApplication();
    setupOpenApi(app);
    await app.init();
    database = app.get(DataSource);
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    await database.query('TRUNCATE players, player_stats, bets, bets_counted');
  });

  async function givePoints(points: Record<string, number>): Promise<void> {
    const players = Object.keys(points);
    await database.query(
      'INSERT INTO players (player_id) SELECT unnest($1::text[])',
      [players],
    );
    await database.query(
      `INSERT INTO player_stats (player_id, points_hundredths)
       SELECT * FROM unnest($1::text[], $2::bigint[])`,
      [players, Object.values(points)],
    );
  }

  async function getLeaderboard(playerId?: string): Promise<Leaderboard> {
    const get = request(app.getHttpServer()).get('/leaderboard');
    if (playerId !== undefined) void get.set('X-Player-Id', playerId);
    const response = await get.expect(200);
    return response.body as Leaderboard;
  }

  it('is empty without players', async () => {
    expect(await getLeaderboard()).toEqual({ top_100: [] });
  });

  it('gives equal points the same position and skips the next one', async () => {
    await givePoints({ carol: 500, bob: 1350, alice: 1350, dave: 0 });
    expect(await getLeaderboard('carol')).toEqual({
      top_100: [
        { player_id: 'alice', position: 1, points: 1350 },
        { player_id: 'bob', position: 1, points: 1350 },
        { player_id: 'carol', position: 3, points: 500 },
        { player_id: 'dave', position: 4, points: 0 },
      ],
      player_position: 3,
    });
  });

  it('has no player_position without the header', async () => {
    await givePoints({ alice: 1 });
    expect(await getLeaderboard()).not.toHaveProperty('player_position');
  });

  it('gives a player it has never seen the position of 0 points', async () => {
    await givePoints({ alice: 100, bob: 50, carol: 0 });
    expect((await getLeaderboard('nobody')).player_position).toBe(3);
    expect((await getLeaderboard('carol')).player_position).toBe(3);
  });

  it('returns 100 players and finds the position of those below', async () => {
    await givePoints(
      Object.fromEntries(
        Array.from({ length: 150 }, (_, i) => [`player-${i + 1}`, 1000 - i]),
      ),
    );
    const { top_100, player_position } = await getLeaderboard('player-120');
    expect(top_100).toHaveLength(100);
    expect(top_100.at(-1)).toEqual({
      player_id: 'player-100',
      position: 100,
      points: 901,
    });
    expect(player_position).toBe(120);
  });

  it('exposes metrics on a port of their own', async () => {
    const server = app.getHttpServer();
    await request(server).get('/leaderboard').expect(200);
    await request(server).get('/made-up').expect(404);
    await request(server).get('/metrics').expect(404);

    const metrics = await readMetrics(app);
    const requests = 'tournament_http_request_duration_seconds_count';
    expect(
      metrics.get(
        `${requests}{method="GET",route="/leaderboard",status="200"}`,
      ),
    ).toBeGreaterThan(0);
    expect(
      metrics.get(`${requests}{method="GET",route="not_found",status="404"}`),
    ).toBe(2);
  });

  it('serves the specification saved in docs/openapi.json', async () => {
    const server = app.getHttpServer();
    const response = await request(server).get('/openapi.json').expect(200);
    // After a change of the API: npm run test:e2e -- -u
    await expect(
      `${JSON.stringify(response.body, null, 2)}\n`,
    ).toMatchFileSnapshot('../docs/openapi.json');
    await request(server).get('/docs').expect(200);
  });
});
