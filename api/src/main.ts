import 'reflect-metadata';
import './db';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function startServer(): Promise<void> {
  const portText = process.env.PORT?.trim() || '4000';
  const serverPort = Number(portText);
  if (!Number.isInteger(serverPort) || serverPort < 1 || serverPort > 65535) {
    throw new Error(`PORT must be a valid port number, got "${portText}"`);
  }

  const nestApp = await NestFactory.create(AppModule);
  nestApp.enableCors({ origin: 'http://localhost:5173' });
  nestApp.enableShutdownHooks();

  await nestApp.listen(serverPort);
  console.log(`Final Check API listening on http://localhost:${serverPort}`);
}

startServer().catch((startupError: unknown) => {
  console.error(startupError);
  process.exit(1);
});
