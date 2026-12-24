import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, DriverOnly, Roles } from '../../common/auth/decorators';
import { AssignMissionDto, CreateMissionDto, DeliveredMissionDto, ListMissionsDto, MissionTransportDto, UpdateMissionDto } from './missions.dto';
import { MissionsService } from './missions.service';

@ApiTags('missions')
@ApiBearerAuth()
@Roles(Role.EXPLOITATION)
@Controller()
export class MissionsController {
  constructor(private readonly missions: MissionsService) {}

  @Get('missions')
  list(@Query() query: ListMissionsDto) {
    return this.missions.list(query);
  }

  @Get('missions/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.missions.get(id);
  }

  @Post('missions')
  create(@Body() dto: CreateMissionDto, @CurrentUser() actor: AuthUser) {
    return this.missions.create(dto, actor);
  }

  @Patch('missions/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateMissionDto, @CurrentUser() actor: AuthUser) {
    return this.missions.update(id, dto, actor);
  }

  /** Km, jours, péages, camion : corrigés par l'exploitation, ou par la compta qui voit l'écart dans le résultat de gestion. */
  @Patch('missions/:id/transport')
  @Roles(Role.EXPLOITATION, Role.COMPTA)
  setTransport(@Param('id', ParseUUIDPipe) id: string, @Body() dto: MissionTransportDto, @CurrentUser() actor: AuthUser) {
    return this.missions.setTransport(id, dto, actor);
  }

  @Delete('missions/:id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.missions.remove(id, actor);
  }

  @Post('missions/:id/assign')
  @HttpCode(200)
  assign(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AssignMissionDto, @CurrentUser() actor: AuthUser) {
    return this.missions.assign(id, dto.driverId ?? null, actor);
  }

  /** Livrée, mais pas dite dans l'application (téléphone en panne, service terminé trop tôt). */
  @Post('missions/:id/delivered')
  @HttpCode(200)
  delivered(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DeliveredMissionDto, @CurrentUser() actor: AuthUser) {
    return this.missions.deliveredByOffice(id, new Date(dto.deliveredAt), actor);
  }

  @Get('me/missions')
  @DriverOnly()
  mine(@CurrentUser() user: AuthUser) {
    return this.missions.mine(user.driverId!);
  }

  @Get('me/missions/:id')
  @DriverOnly()
  getMine(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.missions.getMine(id, user.driverId!);
  }

  @Post('me/missions/:id/start')
  @DriverOnly()
  @HttpCode(200)
  start(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.missions.progress(id, 'start', user);
  }

  @Post('me/missions/:id/enroute')
  @DriverOnly()
  @HttpCode(200)
  enRoute(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.missions.progress(id, 'enroute', user);
  }

  @Post('me/missions/:id/arrived')
  @DriverOnly()
  @HttpCode(200)
  arrived(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.missions.progress(id, 'arrived', user);
  }

  @Post('me/missions/:id/loaded')
  @DriverOnly()
  @HttpCode(200)
  loaded(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.missions.progress(id, 'loaded', user);
  }

  @Post('me/missions/:id/deliver')
  @DriverOnly()
  @HttpCode(200)
  deliver(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.missions.progress(id, 'deliver', user);
  }
}
