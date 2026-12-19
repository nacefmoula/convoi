import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UploadedFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { SingleFile, UploadedFileData } from '../files/upload';
import { AssignEquipmentDto, CreateControlDto, CreateEquipmentDto, ListEquipmentDto, UnassignEquipmentDto, UpdateEquipmentDto } from './equipment.dto';
import { EquipmentService } from './equipment.service';

/** Matériels : lecture pour le parc et l'exploitation, modification pour le parc (et l'administrateur) seulement. */
@ApiTags('equipment')
@ApiBearerAuth()
@Roles(Role.PARC, Role.EXPLOITATION)
@Controller('equipment')
export class EquipmentController {
  constructor(private readonly equipment: EquipmentService) {}

  @Get()
  list(@Query() query: ListEquipmentDto) {
    return this.equipment.list(query);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.equipment.get(id);
  }

  @Roles(Role.PARC)
  @Post()
  create(@Body() dto: CreateEquipmentDto, @CurrentUser() actor: AuthUser) {
    return this.equipment.create(dto, actor);
  }

  @Roles(Role.PARC)
  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateEquipmentDto, @CurrentUser() actor: AuthUser) {
    return this.equipment.update(id, dto, actor);
  }

  /** Corriger une erreur de saisie (matériel sans historique). */
  @Roles(Role.PARC)
  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.equipment.remove(id, actor);
  }

  /** Affecte à un camion ou une remorque (l'affectation en cours est close). */
  @Roles(Role.PARC)
  @Post(':id/assign')
  @HttpCode(200)
  assign(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AssignEquipmentDto, @CurrentUser() actor: AuthUser) {
    return this.equipment.assign(id, dto, actor);
  }

  @Roles(Role.PARC)
  @Post(':id/unassign')
  @HttpCode(200)
  unassign(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UnassignEquipmentDto, @CurrentUser() actor: AuthUser) {
    return this.equipment.unassign(id, dto, actor);
  }

  /** Enregistre un contrôle réalisé, avec son document (formulaire, champ « file »). */
  @Roles(Role.PARC)
  @Post(':id/controls')
  @SingleFile()
  addControl(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateControlDto, @UploadedFile() file: UploadedFileData | undefined, @CurrentUser() actor: AuthUser) {
    return this.equipment.addControl(id, dto, file, actor);
  }

  /** Supprime le dernier contrôle (erreur de saisie) : le prochain contrôle est recalculé. */
  @Roles(Role.PARC)
  @Delete(':id/controls/:controlId')
  removeControl(@Param('id', ParseUUIDPipe) id: string, @Param('controlId', ParseUUIDPipe) controlId: string, @CurrentUser() actor: AuthUser) {
    return this.equipment.removeControl(id, controlId, actor);
  }
}
