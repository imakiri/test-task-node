import { Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { BetEvent, type BetAction } from './bet-event.entity.js';

/**
 * Events that are included in player_stats. The queue may deliver an update of the totals more
 * than once, and the key here lets only the first one through.
 */
@Entity('bets_counted', {
  comment:
    'Events already added to player_stats. Locks: written only in the transaction that updates player_stats and holds pg_advisory_xact_lock(1).',
})
export class CountedBetEvent {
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

  @ManyToOne(() => BetEvent)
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
  betEvent?: BetEvent;
}
