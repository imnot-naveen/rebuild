import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

export async function createOperationsApp(logger: false | undefined = undefined) {
  const app = await NestFactory.create(AppModule, { logger });
  if (process.env.WEB_ORIGIN) {
    app.enableCors({
      origin: process.env.WEB_ORIGIN,
      methods: ['GET', 'POST', 'PATCH'],
      allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
    });
  }
  return app;
}

async function bootstrap() {
  const app = await createOperationsApp();
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT ?? 3000));
}

if (require.main === module) {
  void bootstrap().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
