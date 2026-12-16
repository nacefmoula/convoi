import { Injectable } from '@nestjs/common';
import { DriverDocumentType } from '@prisma/client';
import { DEFAULT_THRESHOLDS } from '../../common/expiry';
import { PrismaService } from '../../prisma/prisma.service';

const COMPANY_FIELDS = [
  'name', 'legalForm', 'capital', 'address', 'postalCode', 'city', 'website',
  'siret', 'rcs', 'vatNumber', 'iban', 'bic', 'latePenalty', 'discountTerms', 'recoveryFee',
] as const;
export type Company = Record<(typeof COMPANY_FIELDS)[number], string>;

@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Seuils d'alerte d'échéance, en jours. */
  async alertThresholds(): Promise<number[]> {
    const value = (await this.prisma.appSetting.findUnique({ where: { key: 'alertThresholds' } }))?.value;
    const valid = Array.isArray(value) && value.length > 0 && value.every((v) => Number.isInteger(v));
    return valid ? (value as number[]) : DEFAULT_THRESHOLDS;
  }

  /** Types de documents qui, expirés ou manquants, empêchent de démarrer le service. */
  async blockingDocuments(): Promise<DriverDocumentType[]> {
    const value = (await this.prisma.appSetting.findUnique({ where: { key: 'blockingDocuments' } }))?.value;
    return Array.isArray(value) ? (value as DriverDocumentType[]) : [];
  }

  /** Points de contrôle de l'état des lieux, camion et remorque. */
  async checklists(): Promise<Record<'truck' | 'trailer', { code: string; label: string }[]>> {
    const value = (await this.prisma.appSetting.findUnique({ where: { key: 'checklists' } }))?.value;
    return { truck: [], trailer: [], ...(value as object | undefined) };
  }

  /** Identité et mentions légales de l'entreprise (« À COMPLÉTER » si inconnues). */
  async company(): Promise<Company> {
    const value = (await this.prisma.appSetting.findUnique({ where: { key: 'company' } }))?.value;
    const saved = (value ?? {}) as Partial<Company>;
    return Object.fromEntries(COMPANY_FIELDS.map((key) => [key, saved[key] || 'À COMPLÉTER'])) as Company;
  }
}
