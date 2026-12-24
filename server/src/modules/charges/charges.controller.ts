import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res, UploadedFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import type { Response } from 'express';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { parisDay } from '../../common/dates';
import { SingleFile, UploadedFileData } from '../files/upload';
import { CancelChargeDto, ChargeFiltersDto, ChargeTotalsDto, CreateChargeDto, CreateNatureDto, ListChargesDto, UpdateChargeDto, UpdateNatureDto } from './charges.dto';
import { ChargesService } from './charges.service';

/** Charges de la société, séparées des notes de frais des conducteurs. */
@ApiTags('charges')
@ApiBearerAuth()
@Roles(Role.COMPTA)
@Controller()
export class ChargesController {
  constructor(private readonly charges: ChargesService) {}

  @Get('charges')
  list(@Query() query: ListChargesDto) {
    return this.charges.list(query);
  }

  @Get('charges/checks')
  checks() {
    return this.charges.checks();
  }

  @Get('charges/totals')
  totals(@Query() { year }: ChargeTotalsDto) {
    return this.charges.totals(year);
  }

  /** Mêmes filtres que la liste ; l'export est écrit dans le journal d'audit. */
  @Get('charges/export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async export(@Query() filters: ChargeFiltersDto, @CurrentUser() actor: AuthUser, @Res({ passthrough: true }) response: Response) {
    const csv = await this.charges.exportCsv(filters, actor);
    response.setHeader('Content-Disposition', `attachment; filename="charges-${parisDay(new Date())}.csv"`);
    return csv;
  }

  @Get('charges/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.charges.get(id);
  }

  @Post('charges')
  @SingleFile()
  create(@Body() dto: CreateChargeDto, @UploadedFile() file: UploadedFileData | undefined, @CurrentUser() actor: AuthUser) {
    return this.charges.create(dto, file, actor);
  }

  @Patch('charges/:id')
  @SingleFile()
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateChargeDto, @UploadedFile() file: UploadedFileData | undefined, @CurrentUser() actor: AuthUser) {
    return this.charges.update(id, dto, file, actor);
  }

  @Post('charges/:id/cancel')
  @HttpCode(200)
  cancel(@Param('id', ParseUUIDPipe) id: string, @Body() { reason }: CancelChargeDto, @CurrentUser() actor: AuthUser) {
    return this.charges.cancel(id, reason, actor);
  }

  @Get('charge-natures')
  natures() {
    return this.charges.natures();
  }

  @Post('charge-natures')
  createNature(@Body() dto: CreateNatureDto, @CurrentUser() actor: AuthUser) {
    return this.charges.createNature(dto, actor);
  }

  @Patch('charge-natures/:id')
  updateNature(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateNatureDto, @CurrentUser() actor: AuthUser) {
    return this.charges.updateNature(id, dto, actor);
  }
}
