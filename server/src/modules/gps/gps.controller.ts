import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, DriverOnly, Roles } from '../../common/auth/decorators';
import { PositionBatchDto } from './gps.dto';
import { GpsService } from './gps.service';

@ApiTags('gps')
@ApiBearerAuth()
@Roles(Role.EXPLOITATION)
@Controller()
export class GpsController {
  constructor(private readonly gps: GpsService) {}

  @Post('me/positions')
  @DriverOnly()
  @HttpCode(200)
  receive(@Body() dto: PositionBatchDto, @CurrentUser() user: AuthUser) {
    return this.gps.receive(dto.positions, user);
  }

  @Get('gps/live')
  live() {
    return this.gps.live();
  }

  @Get('duty-sessions/:id/track')
  track(@Param('id', ParseUUIDPipe) id: string) {
    return this.gps.track(id);
  }
}
