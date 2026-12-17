import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AssignmentStatus, Role } from '@prisma/client';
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

  /** Une affectation pour le bureau, avec les avertissements de matériel (jamais envoyés au conducteur). */
  private async one<T extends { truckId: string; trailerId: string | null; status: AssignmentStatus }>(assignment: T) {
    return (await this.assignments.withEquipmentWarnings([assignment]))[0];
  }

  @Get('assignments')
  @Roles(Role.EXPLOITATION, Role.PARC)
  async list(@Query() query: ListAssignmentsDto) {
    const page = await this.assignments.list(query);
    return { ...page, items: await this.assignments.withEquipmentWarnings(page.items) };
  }

  @Get('assignments/:id')
  @Roles(Role.EXPLOITATION, Role.PARC)
  async get(@Param('id', ParseUUIDPipe) id: string) {
    return this.one(await this.assignments.get(id));
  }

  @Post('assignments')
  async create(@Body() dto: CreateAssignmentDto, @CurrentUser() actor: AuthUser) {
    return this.one(await this.assignments.create(dto, actor));
  }

  /** Clôture les affectations en conflit (motif obligatoire). */
  @Post('assignments/force')
  async force(@Body() { reason, ...dto }: ForceAssignmentDto, @CurrentUser() actor: AuthUser) {
    return this.one(await this.assignments.create(dto, actor, reason));
  }

  @Patch('assignments/:id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAssignmentDto, @CurrentUser() actor: AuthUser) {
    return this.one(await this.assignments.update(id, dto, actor));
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
