import { Module } from '@nestjs/common';
import { CostController } from './cost.controller';
import { CostFuelService } from './cost-fuel.service';
import { CostOverviewService } from './cost-overview.service';
import { CostSettingsService } from './cost-settings.service';
import { CostSheetsService } from './cost-sheets.service';
import { CostTripsService } from './cost-trips.service';

@Module({
  controllers: [CostController],
  providers: [CostSettingsService, CostFuelService, CostSheetsService, CostTripsService, CostOverviewService],
})
export class CostModule {}
