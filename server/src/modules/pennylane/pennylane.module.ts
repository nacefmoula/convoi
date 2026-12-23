import { Module } from '@nestjs/common';
import { AccountingExportController } from './accounting-export.controller';
import { AccountingExportService } from './accounting-export.service';
import { PennylaneClient } from './pennylane.client';
import { PennylaneController } from './pennylane.controller';
import { PennylaneService } from './pennylane.service';

/** Transmission à la comptabilité : liaison Pennylane (facultative) et export mensuel (toujours disponible). */
@Module({ controllers: [PennylaneController, AccountingExportController], providers: [PennylaneClient, PennylaneService, AccountingExportService] })
export class PennylaneModule {}
