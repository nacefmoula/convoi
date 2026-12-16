import { Module } from '@nestjs/common';
import { DemoGpsService } from './demo-gps.service';

@Module({ providers: [DemoGpsService] })
export class DemoModule {}
