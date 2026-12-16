import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnv } from './common/env';
import { PrismaModule } from './prisma/prisma.module';
import { AlertsModule } from './modules/alerts/alerts.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { DevicesModule } from './modules/devices/devices.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { DriversModule } from './modules/drivers/drivers.module';
import { FilesModule } from './modules/files/files.module';
import { FleetModule } from './modules/fleet/fleet.module';
import { HealthController } from './modules/health/health.controller';
import { SettingsModule } from './modules/settings/settings.module';
import { UsersModule } from './modules/users/users.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    PrismaModule,
    AuditModule,
    AuthModule,
    UsersModule,
    DevicesModule,
    FilesModule,
    SettingsModule,
    AlertsModule,
    DriversModule,
    DocumentsModule,
    FleetModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
