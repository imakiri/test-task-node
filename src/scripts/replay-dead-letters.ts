import { existsSync } from 'node:fs';
import { connect } from 'amqplib';
import { z } from 'zod';
import { rabbitmqEnvSchema } from '../config/env.js';
import { ERROR_TYPES } from '../messaging/bet-event-errors.js';
import { replayDeadLetters } from '../messaging/replay-dead-letters.js';

// Returns the dead letters of one error type to processing: npm run replay -- <error_type>.
const errorType = z.enum(ERROR_TYPES).safeParse(process.argv[2]);
if (!errorType.success) {
  console.error(
    `Usage: npm run replay -- <error_type>\n\nerror_type is one of:\n  ${ERROR_TYPES.join('\n  ')}`,
  );
  process.exit(2);
}

if (existsSync('.env')) process.loadEnvFile('.env');
const { RABBITMQ_URL } = rabbitmqEnvSchema.parse(process.env);

const connection = await connect(RABBITMQ_URL);
try {
  const channel = await connection.createConfirmChannel();
  console.log(await replayDeadLetters(channel, errorType.data));
  await channel.close();
} finally {
  await connection.close();
}
