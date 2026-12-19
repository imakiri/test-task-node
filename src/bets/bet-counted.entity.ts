import { Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { Bet, type BetAction } from './bet.entity.js';

/**
 * Events that are included in player_stats. The queue may deliver an update of the totals more
 * than once, and the key here lets only the first one through.
 */
@Entity('bets_counted')
export class BetCounted {
  @PrimaryColumn({
    name: 'bet_id',
    type: 'text',
    primaryKeyConstraintName: 'bets_counted_pkey',
  })
  betId: string;

  @PrimaryColumn({
    name: 'bet_action',
    type: 'text',
    primaryKeyConstraintName: 'bets_counted_pkey',
  })
  betAction: BetAction;

  @ManyToOne(() => Bet)
  @JoinColumn([
    {
      name: 'bet_id',
      referencedColumnName: 'betId',
      foreignKeyConstraintName: 'bets_counted_bet_fkey',
    },
    {
      name: 'bet_action',
      referencedColumnName: 'betAction',
      foreignKeyConstraintName: 'bets_counted_bet_fkey',
    },
  ])
  bet?: Bet;
}
