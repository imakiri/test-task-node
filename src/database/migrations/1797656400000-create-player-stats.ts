import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Nothing has written bets before this migration, so there are no totals to fill in. */
export class CreatePlayerStats1797656400000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE player_stats (
        player_id            text        NOT NULL,
        updated_at           timestamptz NOT NULL DEFAULT now(),
        accepted_bets_count  bigint      NOT NULL DEFAULT 0,
        cancelled_bets_count bigint      NOT NULL DEFAULT 0,
        points_hundredths    bigint      NOT NULL DEFAULT 0,
        net_win_usd_cents    bigint      NOT NULL DEFAULT 0,
        CONSTRAINT player_stats_pkey PRIMARY KEY (player_id),
        CONSTRAINT player_stats_player_id_fkey FOREIGN KEY (player_id) REFERENCES players (player_id),
        CONSTRAINT player_stats_totals_check CHECK (
          accepted_bets_count >= 0 AND cancelled_bets_count >= 0 AND points_hundredths >= 0
        )
      )
    `);
    await queryRunner.query(`
      CREATE INDEX player_stats_points_hundredths_idx ON player_stats (points_hundredths)
    `);

    // The leaderboard reads player_stats now, nothing searches bets by player.
    await queryRunner.query('DROP INDEX bets_settled_player_id_idx');

    // bet.rollback carries player_id too, so the column is filled on every row.
    await queryRunner.query(`
      ALTER TABLE bets
        ALTER COLUMN player_id SET NOT NULL,
        ADD COLUMN net_win_usd_cents bigint,
        DROP CONSTRAINT bets_settlement_columns_check,
        ADD CONSTRAINT bets_settlement_columns_check CHECK (
          CASE bet_action
            WHEN 'settled' THEN num_nulls(currency, stake, win_amount, usd_rate_e8, points_hundredths, net_win_usd_cents, settled_at) = 0
            ELSE num_nonnulls(currency, stake, win_amount, usd_rate_e8, points_hundredths, net_win_usd_cents, settled_at) = 0
          END
        )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE bets
        DROP CONSTRAINT bets_settlement_columns_check,
        ADD CONSTRAINT bets_settlement_columns_check CHECK (
          CASE bet_action
            WHEN 'settled' THEN num_nulls(player_id, currency, stake, win_amount, usd_rate_e8, points_hundredths, settled_at) = 0
            ELSE num_nonnulls(currency, stake, win_amount, usd_rate_e8, points_hundredths, settled_at) = 0
          END
        ),
        DROP COLUMN net_win_usd_cents,
        ALTER COLUMN player_id DROP NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX bets_settled_player_id_idx ON bets (player_id) WHERE bet_action = 'settled'
    `);
    await queryRunner.query('DROP TABLE player_stats');
  }
}
