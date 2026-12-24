import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, DriverOnly, Roles } from '../../common/auth/decorators';
import { DutyStepDto, ListSessionsDto, StartDutyDto } from './duty.dto';
import { DutyService } from './duty.service';

@ApiTags('duty')
@ApiBearerAuth()
@Roles(Role.EXPLOITATION)
@Controller()
export class DutyController {
  constructor(private readonly duty: DutyService) {}

  @Get('me/duty/current')
  @DriverOnly()
  current(@CurrentUser() user: AuthUser) {
    return this.duty.current(user);
  }

  @Get('me/duty/checks')
  @DriverOnly()
  checks(@CurrentUser() user: AuthUser) {
    return this.duty.checks(user.driverId!);
  }

  @Post('me/duty/start')
  @DriverOnly()
  start(@Body() dto: StartDutyDto, @CurrentUser() user: AuthUser) {
    return this.duty.start(user, dto);
  }

  @Post('me/duty/pause')
  @DriverOnly()
  @HttpCode(200)
  pause(@Body() dto: DutyStepDto, @CurrentUser() user: AuthUser) {
    return this.duty.pause(user, dto.at);
  }

  @Post('me/duty/resume')
  @DriverOnly()
  @HttpCode(200)
  resume(@Body() dto: DutyStepDto, @CurrentUser() user: AuthUser) {
    return this.duty.resume(user, dto.at);
  }

  @Post('me/duty/end')
  @DriverOnly()
  @HttpCode(204)
  end(@Body() dto: DutyStepDto, @CurrentUser() user: AuthUser) {
    return this.duty.end(user, dto.at);
  }

  @Get('duty-sessions')
  list(@Query() query: ListSessionsDto) {
    return this.duty.list(query);
  }

  @Post('duty-sessions/:id/close')
  @HttpCode(200)
  close(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.duty.close(id, actor);
  }
}
