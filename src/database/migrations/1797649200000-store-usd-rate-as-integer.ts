import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Nothing has written bets before this migration, so there are no rates to convert. */
export class StoreUsdRateAsInteger1797649200000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE bets RENAME COLUMN usd_rate TO usd_rate_e8',
    );
    await queryRunner.query(
      'ALTER TABLE bets ALTER COLUMN usd_rate_e8 TYPE bigint',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE bets ALTER COLUMN usd_rate_e8 TYPE numeric',
    );
    await queryRunner.query(
      'ALTER TABLE bets RENAME COLUMN usd_rate_e8 TO usd_rate',
    );
  }
}
