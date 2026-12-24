import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnv } from './common/env';
import { PrismaModule } from './prisma/prisma.module';
import { AlertsModule } from './modules/alerts/alerts.module';
import { AssignmentsModule } from './modules/assignments/assignments.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { ChargesModule } from './modules/charges/charges.module';
import { ClientsModule } from './modules/clients/clients.module';
import { DemoModule } from './modules/demo/demo.module';
import { DevicesModule } from './modules/devices/devices.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { DriversModule } from './modules/drivers/drivers.module';
import { DutyModule } from './modules/duty/duty.module';
import { FilesModule } from './modules/files/files.module';
import { FleetModule } from './modules/fleet/fleet.module';
import { GpsModule } from './modules/gps/gps.module';
import { HealthController } from './modules/health/health.controller';
import { InspectionsModule } from './modules/inspections/inspections.module';
import { ExpensesModule } from './modules/expenses/expenses.module';
import { LeavesModule } from './modules/leaves/leaves.module';
import { MessagesModule } from './modules/messages/messages.module';
import { MissionsModule } from './modules/missions/missions.module';
import { RepairsModule } from './modules/repairs/repairs.module';
import { RoutingModule } from './modules/routing/routing.module';
import { SettingsModule } from './modules/settings/settings.module';
import { UsersModule } from './modules/users/users.module';
import { InvoicesModule } from './modules/invoices/invoices.module';
import { QuotesModule } from './modules/quotes/quotes.module';
import { WaybillsModule } from './modules/waybills/waybills.module';
import { BillingModule } from './modules/billing/billing.module';
import { CostModule } from './modules/cost/cost.module';
import { LeaseModule } from './modules/lease/lease.module';
import { HrModule } from './modules/hr/hr.module';
import { EquipmentModule } from './modules/equipment/equipment.module';
import { ProfitabilityModule } from './modules/profitability/profitability.module';
import { RatingsModule } from './modules/ratings/ratings.module';
import { RemindersModule } from './modules/reminders/reminders.module';
import { PennylaneModule } from './modules/pennylane/pennylane.module';
import { PrivacyModule } from './modules/privacy/privacy.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    PrismaModule,
    AuditModule,
    AuthModule,
    UsersModule,
    DevicesModule,
    FilesModule,
    RoutingModule,
    SettingsModule,
    AlertsModule,
    DriversModule,
    DocumentsModule,
    FleetModule,
    AssignmentsModule,
    DutyModule,
    InspectionsModule,
    GpsModule,
    ExpensesModule,
    ChargesModule,
    RepairsModule,
    LeavesModule,
    MessagesModule,
    MissionsModule,
    ClientsModule,
    InvoicesModule,
    QuotesModule,
    WaybillsModule,
    BillingModule,
    CostModule,
    LeaseModule,
    HrModule,
    RatingsModule,
    EquipmentModule,
    ProfitabilityModule,
    RemindersModule,
    PennylaneModule,
    PrivacyModule,
    DemoModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
