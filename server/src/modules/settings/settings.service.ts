import { Injectable } from '@nestjs/common';
import { DriverDocumentType, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { DEFAULT_THRESHOLDS, DocumentThresholds } from '../../common/expiry';
import { CRITERIA, Coefficients, DEFAULT_COEFFICIENTS } from '../../common/rating';
import { LEAVE_RULES_DEFAULTS, LeaveRules } from '../../common/leave-rights';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { COMPANY_DEFAULTS, Company } from './company';
import { REMINDER_DEFAULTS, ReminderSettings } from './reminders';
import { TEMPLATE_DEFAULTS, Templates } from './templates';
import { RETENTION_DEFAULTS, RetentionSettings } from '../privacy/retention';

export type Checklists = Record<'truck' | 'trailer', { code: string; label: string }[]> & {
  /** Dernier numéro de code donné, par liste : un point retiré ne rend jamais son code. */
  nextCode?: Record<'truck' | 'trailer', number>;
};

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Écrit un réglage et le journalise dans la même transaction (avant / après). */
  save(key: string, value: Prisma.InputJsonValue, actor: AuthUser, tx?: Prisma.TransactionClient) {
    const write = async (db: Prisma.TransactionClient) => {
      const before = await db.appSetting.findUnique({ where: { key } });
      const after = await db.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'AppSetting', entityId: key, before, after }, db);
      return after;
    };
    return tx ? write(tx) : this.prisma.$transaction(write);
  }

  /** Seuils d'alerte d'échéance, en jours. */
  async alertThresholds(): Promise<number[]> {
    const value = (await this.prisma.appSetting.findUnique({ where: { key: 'alertThresholds' } }))?.value;
    const valid = Array.isArray(value) && value.length > 0 && value.every((v) => Number.isInteger(v));
    return valid ? (value as number[]) : DEFAULT_THRESHOLDS;
  }

  /** Seuils par défaut, et ceux réglés pour un type de document conducteur (Paramètres › Documents). */
  async documentThresholds(): Promise<DocumentThresholds> {
    const [fallback, byType] = await Promise.all([this.alertThresholds(), this.customThresholds()]);
    return new DocumentThresholds(fallback, byType);
  }

  /** Seuils propres à un type ; un type absent garde ceux par défaut. */
  async customThresholds(): Promise<Partial<Record<DriverDocumentType, number[]>>> {
    const value = (await this.prisma.appSetting.findUnique({ where: { key: 'documentThresholds' } }))?.value;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const valid = (list: unknown): list is number[] => Array.isArray(list) && list.length > 0 && list.every((v) => Number.isInteger(v));
    return Object.fromEntries(Object.entries(value).filter(([, list]) => valid(list)));
  }

  /** Types de documents qui, expirés ou manquants, empêchent de démarrer le service. */
  async blockingDocuments(): Promise<DriverDocumentType[]> {
    const value = (await this.prisma.appSetting.findUnique({ where: { key: 'blockingDocuments' } }))?.value;
    return Array.isArray(value) ? (value as DriverDocumentType[]) : [];
  }

  /** Points de contrôle de l'état des lieux, camion et remorque. */
  async checklists(): Promise<Checklists> {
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

  /** Relances des factures : délais, textes, taux des pénalités, envoi automatique (désactivé tant que l'administrateur n'a rien réglé). */
  async reminders(): Promise<ReminderSettings> {
    const value = (await this.prisma.appSetting.findUnique({ where: { key: 'reminders' } }))?.value;
    return { ...REMINDER_DEFAULTS, ...(value as Partial<ReminderSettings> | undefined) };
  }

  /** Règles du compteur de congés (jours ouvrables, 1er juin, jamais perdus seuls, tant que la RH n'a rien réglé). */
  async leaveRules(): Promise<LeaveRules> {
    const value = (await this.prisma.appSetting.findUnique({ where: { key: 'leaveRules' } }))?.value;
    return { ...LEAVE_RULES_DEFAULTS, ...(value as Partial<LeaveRules> | undefined) };
  }

  /** Durées de conservation des données personnelles, en mois. */
  async retention(): Promise<RetentionSettings> {
    const value = (await this.prisma.appSetting.findUnique({ where: { key: 'retention' } }))?.value;
    return { ...RETENTION_DEFAULTS, ...(value as Partial<RetentionSettings> | undefined) };
  }

  /** Modèles de documents : pied de page des factures et devis, message d'envoi de la facture. */
  async templates(): Promise<Templates> {
    const value = (await this.prisma.appSetting.findUnique({ where: { key: 'documentTemplates' } }))?.value as Partial<Templates> | undefined;
    return { ...TEMPLATE_DEFAULTS, ...Object.fromEntries(Object.entries(value ?? {}).filter(([k, v]) => k in TEMPLATE_DEFAULTS && typeof v === 'string')) };
  }
}
