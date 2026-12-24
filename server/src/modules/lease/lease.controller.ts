import { Body, Controller, Delete, Get, HttpCode, Param, ParseEnumPipe, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { VehicleDocumentsService } from '../fleet/vehicle-documents.service';
import { EndLeaseDto, ListLeasesDto, UpdateLeaseDto } from './lease.dto';
import { LeaseKind, LeaseService } from './lease.service';

const KINDS = { truck: 'truck', trailer: 'trailer' } as const;
const kind = () => new ParseEnumPipe(KINDS);

/**
 * Contrats LLD / LOA. Lecture : parc, comptabilité et administrateur. Modification : parc et administrateur seulement.
 * Le loyer est celui de la fiche coûts (une seule saisie).
 */
@ApiTags('leases')
@ApiBearerAuth()
@Roles(Role.PARC, Role.COMPTA)
@Controller('leases')
export class LeaseController {
  constructor(
    private readonly leases: LeaseService,
    private readonly vehicleDocuments: VehicleDocumentsService,
  ) {}

  @Get()
  list(@Query() query: ListLeasesDto) {
    return this.leases.list(query);
  }

  @Get('vehicle/:kind/:id')
  get(@Param('kind', kind()) k: LeaseKind, @Param('id', ParseUUIDPipe) id: string) {
    return this.leases.get(k, id);
  }

  /** Contrat, échéancier et avenants. Ils s'ajoutent et se modifient par la fiche du véhicule (parc). */
  @Get('vehicle/:kind/:id/documents')
  documents(@Param('kind', kind()) k: LeaseKind, @Param('id', ParseUUIDPipe) id: string) {
    return this.vehicleDocuments.leaseDocuments(k, id);
  }

  @Roles(Role.PARC)
  @Put('vehicle/:kind/:id')
  save(@Param('kind', kind()) k: LeaseKind, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateLeaseDto, @CurrentUser() actor: AuthUser) {
    return this.leases.save(k, id, dto, actor);
  }

  /** Terminer le contrat : véhicule restitué, option d'achat levée ou prolongation. */
  @Roles(Role.PARC)
  @Post('vehicle/:kind/:id/end')
  @HttpCode(200)
  end(@Param('kind', kind()) k: LeaseKind, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EndLeaseDto, @CurrentUser() actor: AuthUser) {
    return this.leases.end(k, id, dto, actor);
  }

  /** Corriger une erreur de saisie : le contrat disparaît (à ne pas utiliser pour un contrat réellement terminé). */
  @Roles(Role.PARC)
  @Delete('vehicle/:kind/:id')
  remove(@Param('kind', kind()) k: LeaseKind, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.leases.remove(k, id, actor);
  }
}
