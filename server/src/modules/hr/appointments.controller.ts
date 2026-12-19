import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { AppointmentsService } from './appointments.service';
import { FcoPlanningService } from './fco-planning.service';
import { AbsentAppointmentDto, CancelAppointmentDto, CompleteAppointmentDto, CreateAppointmentDto, ListAppointmentsDto, ListFcoDto, PostponeAppointmentDto, UpdateAppointmentDto } from './hr.dto';

/** Rendez-vous RH et planification FCO : RH et administrateur seulement. Jamais renvoyés au conducteur (il ne reçoit que le message). */
@ApiTags('hr')
@ApiBearerAuth()
@Roles(Role.RH)
@Controller()
export class AppointmentsController {
  constructor(
    private readonly appointments: AppointmentsService,
    private readonly fco: FcoPlanningService,
  ) {}

  @Get('appointments')
  list(@Query() query: ListAppointmentsDto) {
    return this.appointments.list(query);
  }

  @Get('appointments/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.appointments.get(id);
  }

  @Post('appointments')
  create(@Body() dto: CreateAppointmentDto, @CurrentUser() actor: AuthUser) {
    return this.appointments.create(dto, actor);
  }

  @Patch('appointments/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAppointmentDto, @CurrentUser() actor: AuthUser) {
    return this.appointments.update(id, dto, actor);
  }

  @Post('appointments/:id/send')
  @HttpCode(200)
  send(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.appointments.send(id, actor);
  }

  @Post('appointments/:id/complete')
  @HttpCode(200)
  complete(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CompleteAppointmentDto, @CurrentUser() actor: AuthUser) {
    return this.appointments.complete(id, dto, actor);
  }

  @Post('appointments/:id/cancel')
  @HttpCode(200)
  cancel(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelAppointmentDto, @CurrentUser() actor: AuthUser) {
    return this.appointments.cancel(id, dto, actor);
  }

  @Post('appointments/:id/absent')
  @HttpCode(200)
  absent(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AbsentAppointmentDto, @CurrentUser() actor: AuthUser) {
    return this.appointments.absent(id, dto, actor);
  }

  /** Reporte le rendez-vous : crée le nouveau rendez-vous (lié) et renvoie celui-ci. */
  @Post('appointments/:id/postpone')
  @HttpCode(200)
  postpone(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PostponeAppointmentDto, @CurrentUser() actor: AuthUser) {
    return this.appointments.postpone(id, dto, actor);
  }

  @Get('fco-planning')
  planning(@Query() query: ListFcoDto) {
    return this.fco.list(query);
  }
}
