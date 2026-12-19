import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { Leaderboard } from './leaderboard.dto.js';

const TOP_SIZE = 100;

@Injectable()
export class LeaderboardService {
  constructor(private readonly dataSource: DataSource) {}

  async getLeaderboard(playerId?: string): Promise<Leaderboard> {
    // One snapshot for both queries: the position matches the top.
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      const top = await manager.query<
        { player_id: string; position: string; points: string }[]
      >(
        `SELECT player_id, points_hundredths AS points,
                rank() OVER (ORDER BY points_hundredths DESC) AS position
         FROM (
           SELECT player_id, points_hundredths FROM player_stats
           ORDER BY points_hundredths DESC, player_id
           LIMIT $1
         ) top
         ORDER BY points_hundredths DESC, player_id`,
        [TOP_SIZE],
      );
      const leaderboard: Leaderboard = {
        // Points are a JSON number, exact up to 2^53: 90 trillion points.
        top_100: top.map((entry) => ({
          player_id: entry.player_id,
          position: Number(entry.position),
          points: Number(entry.points),
        })),
      };
      if (!playerId) return leaderboard;

      // A player without bets has 0 points and a position too.
      const [{ position }] = await manager.query<{ position: string }[]>(
        `SELECT count(*) + 1 AS position FROM player_stats
         WHERE points_hundredths > coalesce(
           (SELECT points_hundredths FROM player_stats WHERE player_id = $1), 0)`,
        [playerId],
      );
      leaderboard.player_position = Number(position);
      return leaderboard;
    });
  }
}
