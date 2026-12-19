import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { CreateWarningDto, ListWarningsDto, UpdateWarningDto } from './hr.dto';
import { WarningsService } from './warnings.service';

/** Avertissements : RH et administrateur seulement. Ni suppression, ni modification après l'envoi (archivage seulement). */
@ApiTags('hr')
@ApiBearerAuth()
@Roles(Role.RH)
@Controller('warnings')
export class WarningsController {
  constructor(private readonly warnings: WarningsService) {}

  @Get()
  list(@Query() query: ListWarningsDto) {
    return this.warnings.list(query);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.warnings.get(id);
  }

  @Post()
  create(@Body() dto: CreateWarningDto, @CurrentUser() actor: AuthUser) {
    return this.warnings.create(dto, actor);
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateWarningDto, @CurrentUser() actor: AuthUser) {
    return this.warnings.update(id, dto, actor);
  }

  @Post(':id/send')
  @HttpCode(200)
  send(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.warnings.send(id, actor);
  }

  @Post(':id/archive')
  @HttpCode(200)
  archive(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.warnings.archive(id, actor);
  }
}
