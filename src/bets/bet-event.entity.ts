import {
  Check,
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { Player } from '../players/player.entity.js';

export const BET_ACTIONS = ['settled', 'rollback'] as const;
export type BetAction = (typeof BET_ACTIONS)[number];

/**
 * Append-only: rows are never updated or deleted.
 * One row per bet event, not per bet: a settled and then rolled back bet has two rows.
 * Settlement columns are filled on 'settled' rows and NULL on 'rollback' rows.
 * bigint columns are strings on purpose: pg returns them so, and Number would lose precision.
 */
@Entity('bets', {
  comment:
    'Append-only, one row per bet event. Saved in one transaction with the change of player_stats, so every row is counted there. Locks: the transaction first locks the players, see players. The primary key lets only one copy of an event in.',
})
@Check('bets_bet_action_check', `bet_action IN ('settled', 'rollback')`)
@Check(
  'bets_settlement_columns_check',
  `CASE bet_action
    WHEN 'settled' THEN num_nulls(currency, stake, win_amount, usd_rate_e8, points_hundredths, net_win_usd_cents, settled_at) = 0
    ELSE num_nonnulls(currency, stake, win_amount, usd_rate_e8, points_hundredths, net_win_usd_cents, settled_at) = 0
  END`,
)
@Check(
  'bets_amounts_check',
  `stake >= 0 AND win_amount >= 0 AND usd_rate_e8 > 0 AND points_hundredths >= 0`,
)
export class BetEvent {
  @PrimaryColumn({
    name: 'bet_id',
    type: 'text',
    primaryKeyConstraintName: 'bets_pkey',
  })
  betId: string;

  @PrimaryColumn({
    name: 'bet_action',
    type: 'text',
    primaryKeyConstraintName: 'bets_pkey',
  })
  betAction: BetAction;

  @Column({ name: 'player_id', type: 'text' })
  playerId: string;

  @ManyToOne(() => Player)
  @JoinColumn({
    name: 'player_id',
    foreignKeyConstraintName: 'bets_player_id_fkey',
  })
  player?: Player;

  /** Numeric code by ISO 4217: 840 is USD, 417 is KGS. */
  @Column({ type: 'smallint', nullable: true })
  currency: number | null;

  /** In minor units of the currency by ISO 4217: 12.50 EUR is 1250. Same for win_amount. */
  @Column({ type: 'bigint', nullable: true })
  stake: string | null;

  @Column({ name: 'win_amount', type: 'bigint', nullable: true })
  winAmount: string | null;

  /**
   * Rate applied at scoring time, so a later config change does not alter earned points.
   * USD per one unit of the currency, multiplied by 10^8: 1.08 is 108000000.
   */
  @Column({ name: 'usd_rate_e8', type: 'bigint', nullable: true })
  usdRateE8: string | null;

  /** Hundredths of a point: 1 USD is 1 point, so 1 US cent is 1 here. */
  @Column({ name: 'points_hundredths', type: 'bigint', nullable: true })
  pointsHundredths: string | null;

  /** win_amount - stake in US cents, negative for a lost bet. A cancelled bet subtracts this very value. */
  @Column({ name: 'net_win_usd_cents', type: 'bigint', nullable: true })
  netWinUsdCents: string | null;

  @Column({ name: 'settled_at', type: 'timestamptz', nullable: true })
  settledAt: Date | null;

  @Column({ name: 'received_at', type: 'timestamptz', default: () => 'now()' })
  receivedAt: Date;
}
