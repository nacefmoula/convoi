import { Module } from '@nestjs/common';
import { CostModule } from '../cost/cost.module';
import { ProfitabilityController } from './profitability.controller';
import { ProfitabilityService } from './profitability.service';

@Module({ imports: [CostModule], controllers: [ProfitabilityController], providers: [ProfitabilityService] })
export class ProfitabilityModule {}
