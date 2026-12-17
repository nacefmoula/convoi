import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { DriverNotesService } from './driver-notes.service';

export class NoteDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString() @IsNotEmpty() @MaxLength(4000)
  body: string;
}

/**
 * Notes internes RH sur un conducteur. Réservées à la RH et au SUPER_ADMIN : un conducteur, l'exploitation, le parc
 * ou la comptabilité reçoivent 403. Ces notes ne figurent dans aucune autre réponse de l'API (fiche conducteur, /me...).
 */
@ApiTags('driver-notes')
@ApiBearerAuth()
@Roles(Role.RH)
@Controller()
export class DriverNotesController {
  constructor(private readonly notes: DriverNotesService) {}

  @Get('drivers/:id/notes')
  list(@Param('id', ParseUUIDPipe) id: string) {
    return this.notes.list(id);
  }

  @Post('drivers/:id/notes')
  create(@Param('id', ParseUUIDPipe) id: string, @Body() dto: NoteDto, @CurrentUser() actor: AuthUser) {
    return this.notes.create(id, dto.body, actor);
  }

  @Patch('driver-notes/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: NoteDto, @CurrentUser() actor: AuthUser) {
    return this.notes.update(id, dto.body, actor);
  }

  @Delete('driver-notes/:id')
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.notes.remove(id, actor);
  }
}
