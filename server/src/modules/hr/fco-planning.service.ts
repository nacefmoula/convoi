import { Injectable } from '@nestjs/common';
import { expiryStatus } from '../../common/expiry';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { FCO_DOCUMENTS, view } from './appointments.service';
import { ListFcoDto } from './hr.dto';
import { DRIVER, MESSAGE, PERSON } from './hr-common';

/**
 * Planification FCO : les conducteurs actifs avec l'échéance de leur FCO et de leur FIMO / CQC, la plus proche d'abord,
 * et la session planifiée s'il y en a une (un rendez-vous de type FCO). Quand un document a été renouvelé depuis la planification,
 * la ligne le signale : la session peut être marquée effectuée, reliée à ce document.
 */
@Injectable()
export class FcoPlanningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  async list({ view: scope = 'all' }: ListFcoDto) {
    const thresholds = await this.settings.documentThresholds();
    const drivers = await this.prisma.driver.findMany({
      where: { status: 'ACTIVE' },
      select: {
        id: true,
        status: true,
        user: { select: { firstName: true, lastName: true } },
        documents: { where: { type: { in: [...FCO_DOCUMENTS] }, archivedAt: null }, select: { id: true, type: true, expiresAt: true, createdAt: true } },
        appointments: {
          where: { kind: 'FCO', status: 'PLANNED' },
          include: { driver: DRIVER, createdBy: PERSON, message: MESSAGE, document: { select: { id: true, type: true, expiresAt: true } }, postponedFrom: { select: { id: true, scheduledAt: true } }, postponedTo: { select: { id: true, scheduledAt: true } } },
          orderBy: { scheduledAt: 'asc' },
          take: 1,
        },
      },
    });

    const rows = drivers.map(({ documents, appointments, ...driver }) => {
      const docs = documents
        .map((d) => ({ id: d.id, type: d.type, expiresAt: d.expiresAt, createdAt: d.createdAt, ...expiryStatus(d.expiresAt, thresholds, undefined, d.type) }))
        .sort((a, b) => (a.expiresAt?.getTime() ?? Infinity) - (b.expiresAt?.getTime() ?? Infinity));
      const due = docs.find((d) => d.expiresAt) ?? null;
      const session = appointments[0] ? view(appointments[0]) : null;
      // Document renouvelé depuis la planification de la session
      const renewed = session ? docs.filter((d) => d.createdAt > session.createdAt && !!d.expiresAt && d.expiresAt > session.scheduledAt).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null : null;
      return {
        driver,
        documents: docs.map(({ createdAt: _created, ...doc }) => doc),
        due: due && { type: due.type, expiresAt: due.expiresAt, status: due.status, daysLeft: due.daysLeft },
        session,
        renewedDocument: renewed && { id: renewed.id, type: renewed.type, expiresAt: renewed.expiresAt },
      };
    });
    rows.sort((a, b) => (a.due?.expiresAt?.getTime() ?? Infinity) - (b.due?.expiresAt?.getTime() ?? Infinity) || a.driver.user.lastName.localeCompare(b.driver.user.lastName));

    const needs = (r: (typeof rows)[number]) => r.due?.status === 'EXPIRED' || r.due?.status === 'EXPIRING';
    const summary = {
      total: rows.length,
      expired: rows.filter((r) => r.due?.status === 'EXPIRED').length,
      expiring: rows.filter((r) => r.due?.status === 'EXPIRING').length,
      planned: rows.filter((r) => r.session).length,
      toPlan: rows.filter((r) => needs(r) && !r.session).length,
    };
    const items = { all: rows, due: rows.filter(needs), planned: rows.filter((r) => r.session), unplanned: rows.filter((r) => needs(r) && !r.session) }[scope];
    return { summary, items };
  }
}
