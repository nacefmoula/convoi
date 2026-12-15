import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { PrismaExceptionFilter } from './common/prisma-exception.filter';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);

  app.setGlobalPrefix('api');
  // Validation de toutes les entrées : les champs inconnus sont refusés
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new PrismaExceptionFilter(app.getHttpAdapter()));
  app.enableCors({ origin: config.get<string>('CORS_ORIGINS', 'http://localhost:5173').split(',') });
  app.enableShutdownHooks();

  const swagger = new DocumentBuilder().setTitle('API Convoi').setVersion('0.1').addBearerAuth().build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, swagger));

  // 0.0.0.0 : nécessaire pour tester avec un téléphone sur le même Wi-Fi
  await app.listen(Number(config.get('PORT', 3000)), '0.0.0.0');
}

void bootstrap();
