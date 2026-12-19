import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreatePlayersAndBets1797638400000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE players (
        player_id  text        NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT players_pkey PRIMARY KEY (player_id)
      )
    `);

    // One row per bet event; see the comment in bet-event.entity.ts.
    await queryRunner.query(`
      CREATE TABLE bets (
        bet_id      text        NOT NULL,
        bet_action  text        NOT NULL,
        player_id   text,
        currency    text,
        stake       numeric,
        win_amount  numeric,
        usd_rate    numeric,
        points      bigint,
        settled_at  timestamptz,
        received_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT bets_pkey PRIMARY KEY (bet_id, bet_action),
        CONSTRAINT bets_player_id_fkey FOREIGN KEY (player_id) REFERENCES players (player_id),
        CONSTRAINT bets_bet_action_check CHECK (bet_action IN ('settled', 'rollback')),
        CONSTRAINT bets_settlement_columns_check CHECK (
          CASE bet_action
            WHEN 'settled' THEN num_nulls(player_id, currency, stake, win_amount, usd_rate, points, settled_at) = 0
            ELSE num_nonnulls(currency, stake, win_amount, usd_rate, points, settled_at) = 0
          END
        ),
        CONSTRAINT bets_amounts_check CHECK (
          stake >= 0 AND win_amount >= 0 AND usd_rate > 0 AND points >= 0
        )
      )
    `);

    await queryRunner.query(`
      CREATE INDEX bets_settled_player_id_idx ON bets (player_id) WHERE bet_action = 'settled'
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE bets');
    await queryRunner.query('DROP TABLE players');
  }
}
