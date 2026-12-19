import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Nothing has written bets before this migration, so there are no currency codes to convert. */
export class StoreCurrencyAsNumericCode1797652800000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE bets ALTER COLUMN currency TYPE smallint USING currency::smallint',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE bets ALTER COLUMN currency TYPE text USING currency::text',
    );
  }
}
