import { Controller, Get, Headers } from '@nestjs/common';
import {
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Leaderboard } from './leaderboard.dto.js';
import { LeaderboardService } from './leaderboard.service.js';

@ApiTags('leaderboard')
@Controller('leaderboard')
export class LeaderboardController {
  constructor(private readonly leaderboard: LeaderboardService) {}

  @Get()
  @ApiOperation({
    summary: 'Top 100 players and the position of one player',
    description: 'May be behind the bets by the time they wait in the queue.',
  })
  @ApiHeader({
    name: 'X-Player-Id',
    required: false,
    description: 'Player whose position to return.',
    schema: { type: 'string', example: 'player-1' },
  })
  @ApiOkResponse({ type: Leaderboard, description: 'Current leaderboard.' })
  getLeaderboard(
    @Headers('x-player-id') playerId?: string,
  ): Promise<Leaderboard> {
    return this.leaderboard.getLeaderboard(playerId);
  }
}
