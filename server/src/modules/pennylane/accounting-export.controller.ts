import { Controller, Get, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Matches } from 'class-validator';
import type { Response } from 'express';
import { Readable } from 'node:stream';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { AccountingExportService } from './accounting-export.service';

class MonthDto {
  /** @example 2026-12 */
  @Matches(/^20\d{2}-(0[1-9]|1[0-2])$/, { message: 'Mois attendu au format AAAA-MM' })
  month: string;
}

/** Export mensuel de la comptabilité : COMPTA et SUPER_ADMIN, avec ou sans Pennylane. */
@ApiTags('accounting-export')
@ApiBearerAuth()
@Roles(Role.COMPTA)
@Controller('accounting-export')
export class AccountingExportController {
  constructor(private readonly exports: AccountingExportService) {}

  @Get('summary')
  summary(@Query() { month }: MonthDto) {
    return this.exports.summary(month);
  }

  @Get()
  async download(@Query() { month }: MonthDto, @CurrentUser() actor: AuthUser, @Res({ passthrough: true }) response: Response) {
    const stream = Readable.from(await this.exports.archive(month, actor), { objectMode: false });
    response.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(stream, { type: 'application/zip', disposition: `attachment; filename="comptabilite-${month}.zip"` });
  }
}
