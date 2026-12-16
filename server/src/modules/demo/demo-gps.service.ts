import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { DEMO_SESSION_ID, STEP_SECONDS, route } from './trajet';

/**
 * Démonstration seulement (DEMO_GPS=true) : fait avancer le camion fictif sur la carte.
 * Ne touche que le service de démonstration, et s'arrête dès qu'il est en pause ou terminé.
 */
@Injectable()
export class DemoGpsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(DemoGpsService.name);
  private readonly points = route();
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  onApplicationBootstrap() {
    if (this.config.get('DEMO_GPS') !== 'true') return;
    this.logger.log('Démonstration : le camion fictif Lyon → Dijon avance sur la carte');
    this.timer = setInterval(() => void this.move().catch((e) => this.logger.error(e)), STEP_SECONDS * 1000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  private async move() {
    const session = await this.prisma.dutySession.findFirst({ where: { id: DEMO_SESSION_ID, status: 'ACTIVE' } });
    if (!session) return;
    const done = await this.prisma.gpsPosition.count({ where: { dutySessionId: session.id } });
    // Arrivé à Dijon, le camion reste à l'arrêt
    const point = this.points[Math.min(done, this.points.length - 1)];
    await this.prisma.gpsPosition.createMany({
      data: [{ ...point, dutySessionId: session.id, driverId: session.driverId, recordedAt: new Date() }],
      skipDuplicates: true,
    });
  }
}
