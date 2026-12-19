import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity('players')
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
