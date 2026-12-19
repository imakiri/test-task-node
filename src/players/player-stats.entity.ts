import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  OneToOne,
  PrimaryColumn,
} from 'typeorm';
import { Player } from './player.entity.js';

/**
 * Totals of a player over the events listed in bets_counted. PlayerStatsUpdater
 * changes both in one transaction, under a lock of this whole table, see DECISIONS.md, 2.
 * The counters only grow, points and the net win go down when a bet is cancelled.
 */
@Entity('player_stats')
@Check(
  'player_stats_totals_check',
  `accepted_bets_count >= 0 AND cancelled_bets_count >= 0 AND points_hundredths >= 0`,
)
@Index('player_stats_points_hundredths_idx', ['pointsHundredths'])
export class PlayerStats {
  @PrimaryColumn({
    name: 'player_id',
    type: 'text',
    primaryKeyConstraintName: 'player_stats_pkey',
  })
  playerId: string;

  @OneToOne(() => Player)
  @JoinColumn({
    name: 'player_id',
    foreignKeyConstraintName: 'player_stats_player_id_fkey',
  })
  player?: Player;

  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt: Date;

  /** Settled bets, including those cancelled later. */
  @Column({ name: 'accepted_bets_count', type: 'bigint', default: 0 })
  acceptedBetsCount: string;

  @Column({ name: 'cancelled_bets_count', type: 'bigint', default: 0 })
  cancelledBetsCount: string;

  @Column({ name: 'points_hundredths', type: 'bigint', default: 0 })
  pointsHundredths: string;

  /** Negative when the player has lost more than won. */
  @Column({ name: 'net_win_usd_cents', type: 'bigint', default: 0 })
  netWinUsdCents: string;
}
