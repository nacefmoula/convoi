import { Module } from '@nestjs/common';
import { LeavesController, MyLeavesController } from './leaves.controller';
import { LeavesService } from './leaves.service';

@Module({ controllers: [MyLeavesController, LeavesController], providers: [LeavesService] })
export class LeavesModule {}
