import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity('players', {
  comment:
    'Locks: a batch inserts its players with ON CONFLICT DO NOTHING in the order of player_id. The transaction that saves events then locks the rows of their players FOR NO KEY UPDATE in the same order, before it writes to bets and player_stats. The same order keeps batches from deadlocks.',
})
export class Player {
  @PrimaryColumn({
    name: 'player_id',
    type: 'text',
    primaryKeyConstraintName: 'players_pkey',
  })
  playerId: string;

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt: Date;
}
