import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity('players', {
  comment:
    'Locks: none taken explicitly. Batches insert with ON CONFLICT DO NOTHING in the order of player_id, so they do not deadlock.',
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
