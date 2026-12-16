import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, DriverOnly, Roles } from '../../common/auth/decorators';
import {
  CreateAssignmentDto,
  CreateMyAssignmentDto,
  ForceAssignmentDto,
  ListAssignmentsDto,
  PeriodDto,
  UpdateAssignmentDto,
} from './assignments.dto';
import { AssignmentsService } from './assignments.service';

@ApiTags('assignments')
@ApiBearerAuth()
@Roles(Role.EXPLOITATION)
@Controller()
export class AssignmentsController {
  constructor(private readonly assignments: AssignmentsService) {}

  @Get('assignments')
  @Roles(Role.EXPLOITATION, Role.PARC)
  list(@Query() query: ListAssignmentsDto) {
    return this.assignments.list(query);
  }

  @Get('assignments/:id')
  @Roles(Role.EXPLOITATION, Role.PARC)
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.assignments.get(id);
  }

  @Post('assignments')
  create(@Body() dto: CreateAssignmentDto, @CurrentUser() actor: AuthUser) {
    return this.assignments.create(dto, actor);
  }

  /** Clôture les affectations en conflit (motif obligatoire). */
  @Post('assignments/force')
  force(@Body() { reason, ...dto }: ForceAssignmentDto, @CurrentUser() actor: AuthUser) {
    return this.assignments.create(dto, actor, reason);
  }

  @Patch('assignments/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAssignmentDto, @CurrentUser() actor: AuthUser) {
    return this.assignments.update(id, dto, actor);
  }

  @Post('assignments/:id/end')
  @HttpCode(200)
  end(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.assignments.end(id, actor);
  }

  @Get('me/available-vehicles')
  @DriverOnly()
  available(@Query() period: PeriodDto, @CurrentUser() user: AuthUser) {
    return this.assignments.availableVehicles(user.driverId!, period);
  }

  @Post('me/assignments')
  @DriverOnly()
  createMine(@Body() dto: CreateMyAssignmentDto, @CurrentUser() user: AuthUser) {
    return this.assignments.createForSelf(dto, user);
  }

  @Get('me/assignments/current')
  @DriverOnly()
  mine(@CurrentUser() user: AuthUser) {
    return this.assignments.mine(user.driverId!);
  }
}
