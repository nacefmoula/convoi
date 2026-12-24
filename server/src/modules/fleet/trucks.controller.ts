import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UploadedFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { SingleFile, UploadedFileData, WithFileDto, requireFile } from '../files/upload';
import { CreateVehicleDocumentDto, CreateTruckDto, ListVehiclesDto, UpdateTruckDto } from './fleet.dto';
import { VehicleDocumentsService } from './vehicle-documents.service';
import { VehiclesService } from './vehicles.service';

@ApiTags('trucks')
@ApiBearerAuth()
@Roles(Role.PARC)
@Controller('trucks')
export class TrucksController {
  constructor(
    private readonly vehicles: VehiclesService,
    private readonly documents: VehicleDocumentsService,
  ) {}

  @Get()
  @Roles(Role.PARC, Role.EXPLOITATION)
  list(@Query() query: ListVehiclesDto, @CurrentUser() user: AuthUser) {
    return this.vehicles.list('truck', query, user);
  }

  @Get(':id')
  @Roles(Role.PARC, Role.EXPLOITATION)
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.vehicles.get('truck', id, user);
  }

  @Post()
  create(@Body() dto: CreateTruckDto, @CurrentUser() actor: AuthUser) {
    return this.vehicles.create('truck', dto, actor);
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTruckDto, @CurrentUser() actor: AuthUser) {
    return this.vehicles.update('truck', id, dto, actor);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.vehicles.remove('truck', id, actor);
  }

  @Post(':id/photo')
  @SingleFile()
  setPhoto(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedFileData | undefined,
    @Body() _body: WithFileDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.vehicles.setPhoto('truck', id, requireFile(file), actor);
  }

  @Get(':id/documents')
  @Roles(Role.PARC, Role.EXPLOITATION)
  listDocuments(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.documents.list('truck', id, user);
  }

  @Post(':id/documents')
  @SingleFile()
  addDocument(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateVehicleDocumentDto,
    @UploadedFile() file: UploadedFileData | undefined,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.documents.create('truck', id, dto, file, actor);
  }
}
