import { Module } from '@nestjs/common';
import { CostController } from './cost.controller';
import { CostFuelService } from './cost-fuel.service';
import { CostMarginsService } from './cost-margins.service';
import { CostOverviewService } from './cost-overview.service';
import { CostSettingsService } from './cost-settings.service';
import { CostSheetsService } from './cost-sheets.service';
import { CostSimulatorService } from './cost-simulator.service';
import { CostTripsService } from './cost-trips.service';
import { FuelSchedulerService } from './fuel-scheduler.service';
import { FuelSourceService } from './fuel-source.service';

@Module({
  controllers: [CostController],
  providers: [CostSettingsService, CostFuelService, CostSheetsService, CostTripsService, CostOverviewService, CostMarginsService, CostSimulatorService, FuelSourceService, FuelSchedulerService],
  // Le résultat de gestion réutilise le moteur : prix du gazole, paramètres de l'année, fiches coûts
  exports: [CostSettingsService, CostFuelService],
})
export class CostModule {}
