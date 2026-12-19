import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Nothing has written points before this migration, so there are no values to convert. */
export class StorePointsInHundredths1797642000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE bets RENAME COLUMN points TO points_hundredths',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE bets RENAME COLUMN points_hundredths TO points',
    );
  }
}
