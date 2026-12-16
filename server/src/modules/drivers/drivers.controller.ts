import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UploadedFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, DriverOnly, Roles } from '../../common/auth/decorators';
import { SingleFile, UploadedFileData, WithFileDto, requireFile } from '../files/upload';
import { CreateDriverDto, ListDriversDto, UpdateDriverDto } from './drivers.dto';
import { DriversService } from './drivers.service';

@ApiTags('drivers')
@ApiBearerAuth()
@Roles(Role.EXPLOITATION, Role.RH)
@Controller('drivers')
export class DriversController {
  constructor(private readonly drivers: DriversService) {}

  @Get()
  list(@Query() query: ListDriversDto) {
    return this.drivers.list(query);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.drivers.get(id);
  }

  @Post()
  create(@Body() dto: CreateDriverDto, @CurrentUser() actor: AuthUser) {
    return this.drivers.create(dto, actor);
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDriverDto, @CurrentUser() actor: AuthUser) {
    return this.drivers.update(id, dto, actor);
  }

  @Post(':id/activation-code')
  resetActivation(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.drivers.resetActivation(id, actor);
  }

  @Post(':id/photo')
  @SingleFile()
  setPhoto(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedFileData | undefined,
    @Body() _body: WithFileDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.drivers.setPhoto(id, requireFile(file), actor);
  }
}

@ApiTags('me')
@ApiBearerAuth()
@DriverOnly()
@Controller('me')
export class MyProfileController {
  constructor(private readonly drivers: DriversService) {}

  @Get('profile')
  profile(@CurrentUser() user: AuthUser) {
    return this.drivers.get(user.driverId!);
  }
}
