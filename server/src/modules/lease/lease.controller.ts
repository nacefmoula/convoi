import { Body, Controller, Delete, Get, Param, ParseEnumPipe, ParseUUIDPipe, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { ListLeasesDto, UpdateLeaseDto } from './lease.dto';
import { LeaseKind, LeaseService } from './lease.service';

const KINDS = { truck: 'truck', trailer: 'trailer' } as const;
const kind = () => new ParseEnumPipe(KINDS);

/** Contrats LLD / LOA : parc et administrateur seulement. Le loyer est celui de la fiche coûts (une seule saisie). */
@ApiTags('leases')
@ApiBearerAuth()
@Roles(Role.PARC)
@Controller('leases')
export class LeaseController {
  constructor(private readonly leases: LeaseService) {}

  @Get()
  list(@Query() query: ListLeasesDto) {
    return this.leases.list(query);
  }

  @Get('vehicle/:kind/:id')
  get(@Param('kind', kind()) k: LeaseKind, @Param('id', ParseUUIDPipe) id: string) {
    return this.leases.get(k, id);
  }

  @Put('vehicle/:kind/:id')
  save(@Param('kind', kind()) k: LeaseKind, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateLeaseDto, @CurrentUser() actor: AuthUser) {
    return this.leases.save(k, id, dto, actor);
  }

  @Delete('vehicle/:kind/:id')
  remove(@Param('kind', kind()) k: LeaseKind, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.leases.remove(k, id, actor);
  }
}
