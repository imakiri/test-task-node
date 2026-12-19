import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class LeaderboardEntry {
  @ApiProperty({ example: 'player-1' })
  player_id: string;

  @ApiProperty({
    type: 'integer',
    minimum: 1,
    example: 1,
    description:
      'Players with equal points share a position, the next one is skipped: 1, 1, 3.',
  })
  position: number;

  @ApiProperty({
    type: 'integer',
    minimum: 0,
    example: 1338,
    description: 'In hundredths of a point: 13.38 points is 1338.',
  })
  points: number;
}

/** The formats are assumptions, see DECISIONS.md: 8, 11, 12. */
export class Leaderboard {
  @ApiProperty({
    type: [LeaderboardEntry],
    maxItems: 100,
    description: 'From the most points to the least.',
  })
  top_100: LeaderboardEntry[];

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    example: 1,
    description:
      'Position of the player from X-Player-Id, also outside the top. Absent without the header. A player without bets has 0 points.',
  })
  player_position?: number;
}
