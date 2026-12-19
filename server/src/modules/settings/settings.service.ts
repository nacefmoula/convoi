import { Injectable } from '@nestjs/common';
import { DriverDocumentType } from '@prisma/client';
import { DEFAULT_THRESHOLDS } from '../../common/expiry';
import { CRITERIA, Coefficients, DEFAULT_COEFFICIENTS } from '../../common/rating';
import { PrismaService } from '../../prisma/prisma.service';
import { COMPANY_DEFAULTS, Company } from './company';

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

  /** Coefficients de la notation mensuelle, par critère (1 partout tant que l'administrateur n'a rien réglé). */
  async ratingCoefficients(): Promise<Coefficients> {
    const value = (await this.prisma.appSetting.findUnique({ where: { key: 'ratingCoefficients' } }))?.value as Partial<Coefficients> | undefined;
    return Object.fromEntries(CRITERIA.map((c) => [c, typeof value?.[c] === 'number' ? value[c] : DEFAULT_COEFFICIENTS[c]])) as Coefficients;
  }

  /** Identité et mentions légales de l'entreprise (« À COMPLÉTER » si inconnues). */
  async company(): Promise<Company> {
    const value = (await this.prisma.appSetting.findUnique({ where: { key: 'company' } }))?.value;
    return { ...COMPANY_DEFAULTS, ...(value as Partial<Company> | undefined) };
  }
}
