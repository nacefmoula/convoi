import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, DriverOnly, Roles } from '../../common/auth/decorators';
import { ApproveLeaveDto, CreateLeaveDto, LeaveBalanceDto, LeavePeriodDto, ListLeavesDto, RefuseLeaveDto } from './leaves.dto';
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

  /** Nombre de jours ouvrés d'une période. */
  @Get('days')
  count(@Query() dto: LeavePeriodDto) {
    return this.leaves.count(dto);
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
  constructor(private readonly leaves: LeavesService) {}

  @Get('leaves')
  list(@Query() query: ListLeavesDto) {
    return this.leaves.list(query);
  }

  @Get('leaves/calendar')
  calendar(@Query() dto: LeavePeriodDto) {
    return this.leaves.calendar(dto);
  }

  @Get('leaves/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.leaves.get(id);
  }

  @Post('leaves/:id/approve')
  @HttpCode(200)
  approve(@Param('id', ParseUUIDPipe) id: string, @Body() { note }: ApproveLeaveDto, @CurrentUser() actor: AuthUser) {
    return this.leaves.approve(id, note, actor);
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

  @Put('drivers/:id/leave-balance')
  setBalance(@Param('id', ParseUUIDPipe) id: string, @Body() { balance }: LeaveBalanceDto, @CurrentUser() actor: AuthUser) {
    return this.leaves.setBalance(id, balance, actor);
  }
}
