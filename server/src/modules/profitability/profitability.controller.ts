import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../../common/auth/decorators';
import { ProfitabilityQueryDto } from './profitability.dto';
import { ProfitabilityService } from './profitability.service';

/** Résultat de gestion : COMPTA et SUPER_ADMIN seulement (il laisse deviner les coûts du personnel). */
@ApiTags('profitability')
@ApiBearerAuth()
@Roles(Role.COMPTA)
@Controller('profitability')
export class ProfitabilityController {
  constructor(private readonly profitability: ProfitabilityService) {}

  @Get()
  get(@Query() { period, date }: ProfitabilityQueryDto) {
    return this.profitability.compute(period, date);
  }
}
