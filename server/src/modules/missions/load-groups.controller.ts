import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsUUID } from 'class-validator';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { LoadGroupsService } from './load-groups.service';

export class LoadGroupDto {
  /** Missions du même chargement : au moins deux. */
  @IsArray() @ArrayMinSize(2, { message: 'Choisissez au moins deux missions' }) @ArrayMaxSize(30) @ArrayUnique() @IsUUID(undefined, { each: true })
  missionIds: string[];
}

@ApiTags('missions')
@ApiBearerAuth()
@Roles(Role.EXPLOITATION)
@Controller('load-groups')
export class LoadGroupsController {
  constructor(private readonly groups: LoadGroupsService) {}

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.groups.get(id);
  }

  @Post()
  create(@Body() { missionIds }: LoadGroupDto, @CurrentUser() actor: AuthUser) {
    return this.groups.create(missionIds, actor);
  }

  @Put(':id')
  setMissions(@Param('id', ParseUUIDPipe) id: string, @Body() { missionIds }: LoadGroupDto, @CurrentUser() actor: AuthUser) {
    return this.groups.setMissions(id, missionIds, actor);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.groups.remove(id, actor);
  }
}
