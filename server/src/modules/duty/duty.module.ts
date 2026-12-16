import { Module } from '@nestjs/common';
import { AssignmentsModule } from '../assignments/assignments.module';
import { DutyController } from './duty.controller';
import { DutyService } from './duty.service';

@Module({ imports: [AssignmentsModule], controllers: [DutyController], providers: [DutyService] })
export class DutyModule {}
