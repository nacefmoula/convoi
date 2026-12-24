import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, DriverOnly, Roles } from '../../common/auth/decorators';
import { UPLOAD } from '../files/upload';
import { CreateInspectionDto, ListInspectionsDto } from './inspections.dto';
import { InspectionFiles, InspectionsService, PHOTO_FIELDS } from './inspections.service';

const FIELDS = [
  { name: 'signature', maxCount: 1 },
  ...Object.entries(PHOTO_FIELDS).map(([name, { max }]) => ({ name, maxCount: max })),
];

@ApiTags('inspections')
@ApiBearerAuth()
@Roles(Role.EXPLOITATION, Role.PARC)
@Controller()
export class InspectionsController {
  constructor(private readonly inspections: InspectionsService) {}

  @Post('me/inspections')
  @DriverOnly()
  @UseInterceptors(FileFieldsInterceptor(FIELDS, UPLOAD))
  @ApiConsumes('multipart/form-data')
  create(
    @Body() dto: CreateInspectionDto,
    @UploadedFiles() files: InspectionFiles | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    return this.inspections.create(dto, files ?? {}, user);
  }

  @Get('me/inspections')
  @DriverOnly()
  mine(@Query() query: ListInspectionsDto, @CurrentUser() user: AuthUser) {
    return this.inspections.list({ ...query, driverId: user.driverId! });
  }

  @Get('inspections')
  list(@Query() query: ListInspectionsDto) {
    return this.inspections.list(query);
  }

  @Get('inspections/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.inspections.get(id);
  }
}
