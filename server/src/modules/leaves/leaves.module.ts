import { Module } from '@nestjs/common';
import { LeaveCountersService } from './leave-counters.service';
import { LeavesController, MyLeavesController } from './leaves.controller';
import { LeavesService } from './leaves.service';

@Module({ controllers: [MyLeavesController, LeavesController], providers: [LeavesService, LeaveCountersService] })
export class LeavesModule {}
