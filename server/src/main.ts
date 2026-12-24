import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { isProduction } from './common/env';
import { PrismaExceptionFilter } from './common/prisma-exception.filter';
import { StrictValidationPipe } from './common/strict-validation.pipe';
import { securityHeaders } from './common/security-headers';

/** Sert le build du back-office (backoffice/dist) ; toute page inconnue renvoie index.html (React Router). */
function serveBackoffice(app: NestExpressApplication, dist?: string) {
  const root = resolve(dist ?? join(__dirname, '..', '..', 'backoffice', 'dist'));
  if (!existsSync(join(root, 'index.html'))) {
    throw new Error(`Back-office non compilé (${root}) : lancez « npm run build » dans backoffice/`);
  }
  // Fichiers de /assets : leur nom change avec leur contenu, le navigateur les garde. index.html : relu à chaque visite.
  app.useStaticAssets(join(root, 'assets'), { prefix: '/assets', index: false, maxAge: '1y', immutable: true, fallthrough: false });
  app.useStaticAssets(root, { index: false, maxAge: '1h' });
  app.use((req: { method: string; path: string }, res: { sendFile: (p: string, o: object) => void }, next: () => void) => {
    // HEAD aussi : c'est ainsi que les services de surveillance interrogent une page
    const page = ['GET', 'HEAD'].includes(req.method) && !req.path.startsWith('/api');
    if (!page) return next();
    res.sendFile(join(root, 'index.html'), { headers: { 'Cache-Control': 'no-cache' } });
  });
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);

  const production = isProduction();
  const demoOnline = config.get('DEMO_ONLINE') === 'true';

  app.disable('x-powered-by');
  app.use(securityHeaders({ https: production }));
  app.setGlobalPrefix('api');
  // Validation de toutes les entrées : les champs inconnus sont refusés
  app.useGlobalPipes(new StrictValidationPipe());
  app.useGlobalFilters(new PrismaExceptionFilter(app.getHttpAdapter()));
  // En production, seul le site lui-même peut appeler l'API depuis un navigateur (l'application mobile n'est pas concernée)
  const origins = production ? config.getOrThrow<string>('PUBLIC_URL') : config.get<string>('CORS_ORIGINS', 'http://localhost:5173');
  app.enableCors({ origin: origins.split(',') });
  app.enableShutdownHooks();

  // Production (Caddy) et « démo en ligne » (./demarrer.sh --en-ligne, tunnel Cloudflare) : une seule adresse publique,
  // qui sert l'API sous /api et le back-office compilé à la racine. Swagger n'y est pas exposé.
  if (production || demoOnline) {
    // L'adresse réelle du visiteur est lue dans X-Forwarded-For, écrite par le seul relais placé devant l'API
    // (sinon la limite de tentatives de connexion compterait tout le monde comme une seule adresse).
    app.set('trust proxy', production ? 1 : 'loopback');
    // Adresse courte pour un service de surveillance
    app.use((req: { url: string; path: string }, _res: unknown, next: () => void) => {
      if (req.path === '/health') req.url = '/api/health';
      next();
    });
    serveBackoffice(app, config.get<string>('BACKOFFICE_DIST'));
  } else {
    const swagger = new DocumentBuilder().setTitle('API Convoi').setVersion('0.1').addBearerAuth().build();
    SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, swagger));
  }

  // 0.0.0.0 : nécessaire pour tester avec un téléphone sur le même Wi-Fi
  await app.listen(Number(config.get('PORT', 3001)), '0.0.0.0');
}

void bootstrap();
