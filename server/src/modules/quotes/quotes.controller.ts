import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProduces, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { pdfResponse } from '../billing/pdf-response';
import { SendDocumentDto } from '../billing/send.dto';
import { CreateQuoteDto, ListQuotesDto, QuoteMissionsDto, QuoteStatusDto, UpdateQuoteDto } from './quotes.dto';
import { QuotesService } from './quotes.service';

@ApiTags('quotes')
@ApiBearerAuth()
@Roles(Role.COMPTA)
@Controller('quotes')
export class QuotesController {
  constructor(private readonly quotes: QuotesService) {}

  @Get()
  list(@Query() query: ListQuotesDto) {
    return this.quotes.list(query);
  }

  /** Missions récentes d'un client, pour en reprendre le trajet et les mètres de plancher dans une ligne de devis. */
  @Get('missions')
  missions(@Query() { clientId }: QuoteMissionsDto) {
    return this.quotes.missions(clientId);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.quotes.get(id);
  }

  @Get(':id/pdf')
  @ApiProduces('application/pdf')
  async pdf(@Param('id', ParseUUIDPipe) id: string) {
    return pdfResponse(await this.quotes.pdf(id));
  }

  @Post()
  create(@Body() dto: CreateQuoteDto, @CurrentUser() actor: AuthUser) {
    return this.quotes.create(dto, actor);
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateQuoteDto, @CurrentUser() actor: AuthUser) {
    return this.quotes.update(id, dto, actor);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.quotes.remove(id, actor);
  }

  @Post(':id/status')
  @HttpCode(200)
  setStatus(@Param('id', ParseUUIDPipe) id: string, @Body() dto: QuoteStatusDto, @CurrentUser() actor: AuthUser) {
    return this.quotes.setStatus(id, dto.status, actor);
  }

  @Post(':id/convert')
  convert(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.quotes.convert(id, actor);
  }

  @Post(':id/send')
  @HttpCode(200)
  send(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SendDocumentDto, @CurrentUser() actor: AuthUser) {
    return this.quotes.send(id, dto, actor);
  }
}
