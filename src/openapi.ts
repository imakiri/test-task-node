import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

/** Serves the specification on /openapi.json and a page to read it and send requests on /docs. */
export function setupOpenApi(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle('Tournament')
    .setDescription('Leaderboard of players scored by their settled bets.')
    .setVersion('1.0')
    .build();
  SwaggerModule.setup(
    'docs',
    app,
    () => SwaggerModule.createDocument(app, config),
    {
      jsonDocumentUrl: 'openapi.json',
      yamlDocumentUrl: 'openapi.yaml',
      // Opens the request form at once, without the "Try it out" button.
      swaggerOptions: { tryItOutEnabled: true },
    },
  );
}
