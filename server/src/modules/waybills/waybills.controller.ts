import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, DriverOnly, Roles } from '../../common/auth/decorators';
import { PaginationDto } from '../../common/pagination.dto';
import { AssignWaybillDto, CreateWaybillDto, ListWaybillsDto } from './waybills.dto';
import { PAGE_FIELDS, WaybillFiles, WaybillsService } from './waybills.service';

const FIELDS = Object.entries(PAGE_FIELDS).map(([name, { max }]) => ({ name, maxCount: max }));

@ApiTags('waybills')
@ApiBearerAuth()
@Controller()
export class WaybillsController {
  constructor(private readonly waybills: WaybillsService) {}

  @Post('me/waybills')
  @DriverOnly()
  @UseInterceptors(FileFieldsInterceptor(FIELDS, { limits: { fileSize: 10 * 1024 * 1024 } }))
  @ApiConsumes('multipart/form-data')
  create(
    @Body() dto: CreateWaybillDto,
    @UploadedFiles() files: WaybillFiles | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    return this.waybills.create(dto, files ?? {}, user);
  }

  @Get('me/waybills')
  @DriverOnly()
  mine(@Query() query: PaginationDto, @CurrentUser() user: AuthUser) {
    return this.waybills.mine(user.driverId!, query);
  }

  @Get('me/waybills/:id')
  @DriverOnly()
  getMine(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.waybills.getMine(id, user.driverId!);
  }

  @Get('waybills')
  @Roles(Role.EXPLOITATION, Role.COMPTA)
  list(@Query() query: ListWaybillsDto) {
    return this.waybills.list(query);
  }

  @Get('waybills/:id')
  @Roles(Role.EXPLOITATION, Role.COMPTA)
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.waybills.get(id);
  }

  @Post('waybills/:id/assign')
  @Roles(Role.EXPLOITATION)
  @HttpCode(200)
  assign(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AssignWaybillDto, @CurrentUser() actor: AuthUser) {
    return this.waybills.assign(id, dto, actor);
  }
}
