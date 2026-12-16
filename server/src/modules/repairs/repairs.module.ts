import { Module } from '@nestjs/common';
import { AssignmentsModule } from '../assignments/assignments.module';
import { MyRepairsController, RepairsController } from './repairs.controller';
import { RepairsService } from './repairs.service';

@Module({ imports: [AssignmentsModule], controllers: [MyRepairsController, RepairsController], providers: [RepairsService] })
export class RepairsModule {}
