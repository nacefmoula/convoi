import { Module } from '@nestjs/common';
import { LoadGroupsController } from './load-groups.controller';
import { LoadGroupsService } from './load-groups.service';
import { MissionsController } from './missions.controller';
import { MissionsService } from './missions.service';

@Module({ controllers: [MissionsController, LoadGroupsController], providers: [MissionsService, LoadGroupsService] })
export class MissionsModule {}
