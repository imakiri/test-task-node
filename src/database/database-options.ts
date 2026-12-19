import type { DataSourceOptions } from 'typeorm';
import { BetEvent } from '../bets/bet-event.entity.js';
import { PlayerStats } from '../players/player-stats.entity.js';
import { Player } from '../players/player.entity.js';
import { CreatePlayersAndBets1797638400000 } from './migrations/1797638400000-create-players-and-bets.js';
import { StorePointsInHundredths1797642000000 } from './migrations/1797642000000-store-points-in-hundredths.js';
import { StoreAmountsInMinorUnits1797645600000 } from './migrations/1797645600000-store-amounts-in-minor-units.js';
import { StoreUsdRateAsInteger1797649200000 } from './migrations/1797649200000-store-usd-rate-as-integer.js';
import { StoreCurrencyAsNumericCode1797652800000 } from './migrations/1797652800000-store-currency-as-numeric-code.js';
import { CreatePlayerStats1797656400000 } from './migrations/1797656400000-create-player-stats.js';
import { CountBetsSeparately1797660000000 } from './migrations/1797660000000-count-bets-separately.js';
import { CreateBetsCounted1797663600000 } from './migrations/1797663600000-create-bets-counted.js';
import { DescribeLocks1797667200000 } from './migrations/1797667200000-describe-locks.js';
import { DropBetsCounted1797670800000 } from './migrations/1797670800000-drop-bets-counted.js';

/** Shared by the API, the worker and the TypeORM CLI. New entities and migrations are listed here. */
export function databaseOptions(url: string): DataSourceOptions {
  return {
    type: 'postgres',
    url,
    // Without it a connection to an unreachable server waits forever.
    connectTimeoutMS: 5_000,
    entities: [Player, PlayerStats, BetEvent],
    migrations: [
      CreatePlayersAndBets1797638400000,
      StorePointsInHundredths1797642000000,
      StoreAmountsInMinorUnits1797645600000,
      StoreUsdRateAsInteger1797649200000,
      StoreCurrencyAsNumericCode1797652800000,
      CreatePlayerStats1797656400000,
      CountBetsSeparately1797660000000,
      CreateBetsCounted1797663600000,
      DescribeLocks1797667200000,
      DropBetsCounted1797670800000,
    ],
    synchronize: false,
  };
}
