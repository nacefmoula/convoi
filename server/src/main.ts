import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { PrismaExceptionFilter } from './common/prisma-exception.filter';

/** Sert le build du back-office (backoffice/dist) ; toute page inconnue renvoie index.html (React Router). */
function serveBackoffice(app: NestExpressApplication, dist?: string) {
  const root = resolve(dist ?? join(__dirname, '..', '..', 'backoffice', 'dist'));
  if (!existsSync(join(root, 'index.html'))) {
    throw new Error(`Back-office non compilé (${root}) : lancez ./demarrer.sh --en-ligne`);
  }
  // Les fichiers de /assets portent un hash dans leur nom : cache long. index.html : jamais en cache.
  app.useStaticAssets(root, { index: false, maxAge: '1h' });
  app.use((req: { method: string; path: string }, res: { sendFile: (p: string, o: object) => void }, next: () => void) => {
    const page = req.method === 'GET' && !req.path.startsWith('/api');
    if (!page) return next();
    res.sendFile(join(root, 'index.html'), { headers: { 'Cache-Control': 'no-cache' } });
  });
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);

  app.setGlobalPrefix('api');
  // Validation de toutes les entrées : les champs inconnus sont refusés
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new PrismaExceptionFilter(app.getHttpAdapter()));
  app.enableCors({ origin: config.get<string>('CORS_ORIGINS', 'http://localhost:5173').split(',') });
  app.enableShutdownHooks();

  // Mode « démo en ligne » (./demarrer.sh --en-ligne) : une seule adresse publique (tunnel Cloudflare)
  // qui sert l'API sous /api et le back-office compilé à la racine. Swagger n'y est pas exposé.
  const online = config.get('DEMO_ONLINE') === 'true';
  if (online) {
    // Le tunnel arrive depuis cette machine : on lit l'adresse réelle du visiteur dans X-Forwarded-For
    // (sinon la limite de tentatives de connexion compterait tout le monde comme une seule adresse).
    app.set('trust proxy', 'loopback');
    serveBackoffice(app, config.get<string>('BACKOFFICE_DIST'));
  } else {
    const swagger = new DocumentBuilder().setTitle('API Convoi').setVersion('0.1').addBearerAuth().build();
    SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, swagger));
  }

  // 0.0.0.0 : nécessaire pour tester avec un téléphone sur le même Wi-Fi
  await app.listen(Number(config.get('PORT', 3001)), '0.0.0.0');
}

void bootstrap();
