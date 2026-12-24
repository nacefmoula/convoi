import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UploadedFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { SingleFile, UploadedFileData, WithFileDto, requireFile } from '../files/upload';
import { CreateVehicleDocumentDto, CreateTrailerDto, ListVehiclesDto, UpdateTrailerDto } from './fleet.dto';
import { VehicleDocumentsService } from './vehicle-documents.service';
import { VehiclesService } from './vehicles.service';

@ApiTags('trailers')
@ApiBearerAuth()
@Roles(Role.PARC)
@Controller('trailers')
export class TrailersController {
  constructor(
    private readonly vehicles: VehiclesService,
    private readonly documents: VehicleDocumentsService,
  ) {}

  @Get()
  @Roles(Role.PARC, Role.EXPLOITATION)
  list(@Query() query: ListVehiclesDto, @CurrentUser() user: AuthUser) {
    return this.vehicles.list('trailer', query, user);
  }

  @Get(':id')
  @Roles(Role.PARC, Role.EXPLOITATION)
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.vehicles.get('trailer', id, user);
  }

  @Post()
  create(@Body() dto: CreateTrailerDto, @CurrentUser() actor: AuthUser) {
    return this.vehicles.create('trailer', dto, actor);
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTrailerDto, @CurrentUser() actor: AuthUser) {
    return this.vehicles.update('trailer', id, dto, actor);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.vehicles.remove('trailer', id, actor);
  }

  @Post(':id/photo')
  @SingleFile()
  setPhoto(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedFileData | undefined,
    @Body() _body: WithFileDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.vehicles.setPhoto('trailer', id, requireFile(file), actor);
  }

  @Get(':id/documents')
  @Roles(Role.PARC, Role.EXPLOITATION)
  listDocuments(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.documents.list('trailer', id, user);
  }

  @Post(':id/documents')
  @SingleFile()
  addDocument(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateVehicleDocumentDto,
    @UploadedFile() file: UploadedFileData | undefined,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.documents.create('trailer', id, dto, file, actor);
  }
}
