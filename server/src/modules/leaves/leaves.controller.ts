import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, DriverOnly, Roles } from '../../common/auth/decorators';
import { SettingsService } from '../settings/settings.service';
import { LeaveCountersService } from './leave-counters.service';
import { ApproveLeaveDto, CountLeaveDto, CreateLeaveDto, LeaveAdjustmentDto, LeaveOpeningDto, LeavePeriodDto, LeaveRulesDto, ListLeavesDto, ShortenLeaveDto, RefuseLeaveDto, WorkRelatedDto } from './leaves.dto';
import { LeavesService } from './leaves.service';

/** Côté conducteur : possible hors service, depuis n'importe lequel de ses appareils. */
@ApiTags('leaves')
@ApiBearerAuth()
@DriverOnly()
@Controller('me/leaves')
export class MyLeavesController {
  constructor(private readonly leaves: LeavesService) {}

  @Get()
  mine(@CurrentUser() user: AuthUser) {
    return this.leaves.mine(user.driverId!);
  }

  /** Nombre de jours d'une période ; congés payés : dépassement éventuel du solde (jamais bloquant). */
  @Get('days')
  count(@Query() dto: CountLeaveDto, @CurrentUser() user: AuthUser) {
    return this.leaves.count(dto, user.driverId!);
  }

  @Post()
  request(@Body() dto: CreateLeaveDto, @CurrentUser() user: AuthUser) {
    return this.leaves.request(dto, user);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  withdraw(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.leaves.withdraw(id, user);
  }
}

@ApiTags('leaves')
@ApiBearerAuth()
@Roles(Role.RH)
@Controller()
export class LeavesController {
  constructor(
    private readonly leaves: LeavesService,
    private readonly counters: LeaveCountersService,
    private readonly settings: SettingsService,
  ) {}

  @Get('leaves')
  list(@Query() query: ListLeavesDto) {
    return this.leaves.list(query);
  }

  @Get('leaves/calendar')
  calendar(@Query() dto: LeavePeriodDto) {
    return this.leaves.calendar(dto);
  }

  /** Compteur de chaque conducteur présent. */
  @Get('leaves/counters')
  listCounters() {
    return this.counters.list();
  }

  /** Écourte un congé validé (arrêt maladie pendant le congé, retour anticipé) : les jours suivants redeviennent libres. */
  @Post('leaves/:id/shorten')
  @HttpCode(200)
  shorten(@Param('id', ParseUUIDPipe) id: string, @Body() { endDate, note }: ShortenLeaveDto, @CurrentUser() actor: AuthUser) {
    return this.leaves.shorten(id, endDate, note, actor);
  }

  @Get('leaves/rules')
  rules() {
    return this.settings.leaveRules();
  }

  /** Les compteurs suivent aussitôt : ils sont recalculés à chaque lecture. */
  @Put('leaves/rules')
  async setRules(@Body() { unit, periodStartMonth, carryOver, carryOverMonths }: LeaveRulesDto, @CurrentUser() actor: AuthUser) {
    await this.settings.save('leaveRules', { unit, periodStartMonth, carryOver, carryOverMonths }, actor);
    return this.settings.leaveRules();
  }

  @Get('leaves/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.leaves.get(id);
  }

  @Post('leaves/:id/approve')
  @HttpCode(200)
  approve(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ApproveLeaveDto, @CurrentUser() actor: AuthUser) {
    return this.leaves.approve(id, dto, actor);
  }

  @Post('leaves/:id/reject')
  @HttpCode(200)
  reject(@Param('id', ParseUUIDPipe) id: string, @Body() { note }: RefuseLeaveDto, @CurrentUser() actor: AuthUser) {
    return this.leaves.reject(id, note, actor);
  }

  @Post('leaves/:id/cancel')
  @HttpCode(200)
  cancel(@Param('id', ParseUUIDPipe) id: string, @Body() { note }: RefuseLeaveDto, @CurrentUser() actor: AuthUser) {
    return this.leaves.cancel(id, note, actor);
  }

  @Put('leaves/:id/work-related')
  setWorkRelated(@Param('id', ParseUUIDPipe) id: string, @Body() { workRelated }: WorkRelatedDto, @CurrentUser() actor: AuthUser) {
    return this.leaves.setWorkRelated(id, workRelated, actor);
  }

  @Get('drivers/:id/leave-counter')
  counter(@Param('id', ParseUUIDPipe) id: string) {
    return this.counters.detail(id);
  }

  @Put('drivers/:id/leave-opening')
  setOpening(@Param('id', ParseUUIDPipe) id: string, @Body() dto: LeaveOpeningDto, @CurrentUser() actor: AuthUser) {
    return this.counters.setOpening(id, dto, actor);
  }

  @Post('drivers/:id/leave-adjustments')
  adjust(@Param('id', ParseUUIDPipe) id: string, @Body() dto: LeaveAdjustmentDto, @CurrentUser() actor: AuthUser) {
    return this.counters.adjust(id, dto, actor);
  }
}
