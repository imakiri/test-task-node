import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Moves the mark of a counted event out of bets, so that bets is append-only. */
export class CreateBetsCounted1797663600000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE bets_counted (
        bet_id     text NOT NULL,
        bet_action text NOT NULL,
        CONSTRAINT bets_counted_pkey PRIMARY KEY (bet_id, bet_action),
        CONSTRAINT bets_counted_bet_fkey FOREIGN KEY (bet_id, bet_action) REFERENCES bets (bet_id, bet_action)
      )
    `);
    await queryRunner.query(`
      INSERT INTO bets_counted (bet_id, bet_action)
      SELECT bet_id, bet_action FROM bets WHERE is_counted
    `);
    await queryRunner.query('ALTER TABLE bets DROP COLUMN is_counted');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE bets ADD COLUMN is_counted boolean NOT NULL DEFAULT false',
    );
    await queryRunner.query(`
      UPDATE bets SET is_counted = true
      FROM bets_counted counted
      WHERE counted.bet_id = bets.bet_id AND counted.bet_action = bets.bet_action
    `);
    await queryRunner.query(`
      CREATE INDEX bets_not_counted_player_id_idx ON bets (player_id) WHERE NOT is_counted
    `);
    await queryRunner.query('DROP TABLE bets_counted');
  }
}
