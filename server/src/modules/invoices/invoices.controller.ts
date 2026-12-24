import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProduces, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { SeenAtDto } from '../../common/resend';
import { AlertsService } from '../alerts/alerts.service';
import { pdfResponse } from '../billing/pdf-response';
import { SendDocumentDto } from '../billing/send.dto';
import {
  CreateInvoiceDto, CreatePaymentDto, CreditNoteDto, FromWaybillsDto, ListInvoicesDto, UpdateInvoiceDto,
} from './invoices.dto';
import { InvoicesService } from './invoices.service';

@ApiTags('invoices')
@ApiBearerAuth()
@Roles(Role.COMPTA)
@Controller('invoices')
export class InvoicesController {
  constructor(
    private readonly invoices: InvoicesService,
    private readonly alerts: AlertsService,
  ) {}

  /** Un règlement ou un avoir ferme (ou rouvre) tout de suite l'alerte de prescription de la facture. */
  private async settled<T>(work: Promise<T>): Promise<T> {
    const result = await work;
    await this.alerts.syncExpiry();
    return result;
  }

  @Get()
  list(@Query() query: ListInvoicesDto) {
    return this.invoices.list(query);
  }

  /** Toutes les factures à encaisser, sans pagination : le total affiché doit être juste, même au-delà de 200 factures. */
  @Get('unpaid')
  unpaid() {
    return this.invoices.unpaid();
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.invoices.get(id);
  }

  @Get(':id/pdf')
  @ApiProduces('application/pdf')
  async pdf(@Param('id', ParseUUIDPipe) id: string) {
    return pdfResponse(await this.invoices.pdf(id));
  }

  @Post()
  create(@Body() dto: CreateInvoiceDto, @CurrentUser() actor: AuthUser) {
    return this.invoices.create(dto, actor);
  }

  @Post('from-waybills')
  fromWaybills(@Body() dto: FromWaybillsDto, @CurrentUser() actor: AuthUser) {
    return this.invoices.createFromWaybills(dto.waybillIds, actor);
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateInvoiceDto, @CurrentUser() actor: AuthUser) {
    return this.invoices.update(id, dto, actor);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.invoices.remove(id, actor);
  }

  @Post(':id/issue')
  @HttpCode(200)
  issue(@Param('id', ParseUUIDPipe) id: string, @Body() { seenAt }: SeenAtDto, @CurrentUser() actor: AuthUser) {
    return this.settled(this.invoices.issue(id, actor, { seenAt }));
  }

  @Post(':id/credit-notes')
  credit(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CreditNoteDto, @CurrentUser() actor: AuthUser) {
    return this.invoices.createCreditNote(id, dto, actor);
  }

  @Post(':id/send')
  @HttpCode(200)
  send(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SendDocumentDto, @CurrentUser() actor: AuthUser) {
    return this.invoices.send(id, dto, actor);
  }

  @Post(':id/payments')
  addPayment(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CreatePaymentDto, @CurrentUser() actor: AuthUser) {
    return this.settled(this.invoices.addPayment(id, dto, actor));
  }

  @Delete(':id/payments/:paymentId')
  removePayment(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.settled(this.invoices.removePayment(id, paymentId, actor));
  }
}
