import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Nothing has written bets before this migration, so there are no amounts to convert. */
export class StoreAmountsInMinorUnits1797645600000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE bets
        ALTER COLUMN stake TYPE bigint,
        ALTER COLUMN win_amount TYPE bigint
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE bets
        ALTER COLUMN stake TYPE numeric,
        ALTER COLUMN win_amount TYPE numeric
    `);
  }
}
