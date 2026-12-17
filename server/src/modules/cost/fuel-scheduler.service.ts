import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { CostFuelService } from './cost-fuel.service';

/**
 * Relevé quotidien du prix du gazole : une vérification par heure, le relevé n'est fait que s'il manque pour aujourd'hui
 * (et si le prix de référence est « dernier prix relevé »). Un échec n'est jamais bloquant : on réessaie à l'heure suivante.
 * Désactivable avec `FUEL_AUTO_REFRESH=false` (utilisé par les tests).
 */
@Injectable()
export class FuelSchedulerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(FuelSchedulerService.name);
  private first?: NodeJS.Timeout;
  private timer?: NodeJS.Timeout;

  constructor(private readonly fuel: CostFuelService) {}

  onApplicationBootstrap() {
    if (process.env.FUEL_AUTO_REFRESH === 'false') return;
    // Premier essai peu après le démarrage, pour ne pas ralentir celui-ci
    this.first = setTimeout(() => void this.tick(), 20_000);
    this.timer = setInterval(() => void this.tick(), 3_600_000);
    this.first.unref();
    this.timer.unref();
  }

  onModuleDestroy() {
    clearTimeout(this.first);
    clearInterval(this.timer);
  }

  private async tick() {
    try {
      if (await this.fuel.isDue()) await this.fuel.refresh();
    } catch (error) {
      this.logger.error(error);
    }
  }
}
