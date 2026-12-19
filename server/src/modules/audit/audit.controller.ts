import { BadRequestException, Controller, Get, Header, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags, IntersectionType } from '@nestjs/swagger';
import { Prisma, Role } from '@prisma/client';
import { IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import type { Response } from 'express';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { addDays, parisMidnight, toDate } from '../../common/dates';
import { PaginationDto } from '../../common/pagination.dto';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService, forDisplay } from './audit.service';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Au-delà, l'export est refusé : mieux vaut réduire la période que livrer un fichier tronqué sans le dire. */
const EXPORT_LIMIT = 20_000;

/** Filtres du journal, communs à la liste et à l'export. */
export class AuditFiltersDto {
  /** Type d'objet : nom du modèle (Driver, Invoice...). */
  @IsOptional() @IsString() @MaxLength(60)
  entity?: string;

  /** Identifiant de l'objet, entier ou début. */
  @IsOptional() @IsString() @MaxLength(60)
  entityId?: string;

  @IsOptional() @IsUUID()
  userId?: string;

  /** Type d'opération : CREATE, UPDATE, DELETE, LOGIN... */
  @IsOptional() @IsString() @Matches(/^[A-Z_]{2,20}$/)
  action?: string;

  /** Premier jour inclus, AAAA-MM-JJ (jour de Paris). */
  @IsOptional() @Matches(DAY, { message: 'from : date au format AAAA-MM-JJ' })
  from?: string;

  /** Dernier jour inclus, AAAA-MM-JJ (jour de Paris). */
  @IsOptional() @Matches(DAY, { message: 'to : date au format AAAA-MM-JJ' })
  to?: string;
}

/** Filtres et pagination de la liste. */
export class AuditQueryDto extends IntersectionType(AuditFiltersDto, PaginationDto) {}

function whereOf(query: AuditFiltersDto): Prisma.AuditLogWhereInput {
  const from = toDate(query.from);
  const to = toDate(query.to);
  if (from && to && from > to) throw new BadRequestException('La date de début suit la date de fin');
  return {
    entity: query.entity,
    entityId: query.entityId ? { startsWith: query.entityId } : undefined,
    userId: query.userId,
    action: query.action,
    createdAt: from || to ? { gte: from ? parisMidnight(from) : undefined, lt: to ? parisMidnight(addDays(to, 1)) : undefined } : undefined,
  };
}

const INCLUDE_USER = { user: { select: { email: true, firstName: true, lastName: true } } } as const;

/** Journal d'audit (W28) : lecture seule, SUPER_ADMIN seulement. Les positions GPS n'y figurent jamais. */
@ApiTags('audit')
@ApiBearerAuth()
@Controller('audit-logs')
export class AuditController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @Roles(Role.SUPER_ADMIN)
  async list(@Query() query: AuditQueryDto) {
    const { page, pageSize } = query;
    const where = whereOf(query);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: INCLUDE_USER,
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return { items: rows.map((row) => ({ ...row, before: forDisplay(row.before), after: forDisplay(row.after) })), total, page, pageSize };
  }

  /** Valeurs proposées par les filtres : ce qui figure réellement dans le journal. */
  @Get('filters')
  @Roles(Role.SUPER_ADMIN)
  async filters() {
    const [entities, actions, authors] = await this.prisma.$transaction([
      this.prisma.auditLog.groupBy({ by: ['entity'], orderBy: { entity: 'asc' } }),
      this.prisma.auditLog.groupBy({ by: ['action'], orderBy: { action: 'asc' } }),
      this.prisma.auditLog.groupBy({ by: ['userId'], where: { userId: { not: null } }, orderBy: { userId: 'asc' } }),
    ]);
    const users = await this.prisma.user.findMany({
      where: { id: { in: authors.flatMap((a) => (a.userId ? [a.userId] : [])) } },
      select: { id: true, email: true, firstName: true, lastName: true },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
    return { entities: entities.map((e) => e.entity), actions: actions.map((a) => a.action), users };
  }

  /** Export CSV des lignes qui correspondent aux filtres (séparateur « ; », UTF-8 avec BOM : ouvre bien dans Excel). L'export est lui-même journalisé. */
  @Get('export')
  @Roles(Role.SUPER_ADMIN)
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async export(@Query() query: AuditFiltersDto, @CurrentUser() actor: AuthUser, @Res({ passthrough: true }) response: Response) {
    const where = whereOf(query);
    const total = await this.prisma.auditLog.count({ where });
    if (total > EXPORT_LIMIT) {
      throw new BadRequestException(`${total} lignes : l'export est limité à ${EXPORT_LIMIT}. Réduisez la période ou ajoutez un filtre.`);
    }
    const rows = await this.prisma.auditLog.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], include: INCLUDE_USER });
    await this.audit.log({ actor: { id: actor.id, ip: actor.ip ?? null }, action: 'EXPORT', entity: 'AuditLog', after: { lignes: rows.length, filtres: query } });
    response.setHeader('Content-Disposition', `attachment; filename="journal-audit-${new Date().toISOString().slice(0, 10)}.csv"`);
    const lines = [
      ['Date et heure', 'Utilisateur', 'E-mail', 'Opération', 'Objet', 'Identifiant', 'Adresse IP', 'Avant', 'Après'],
      ...rows.map((row) => [
        PARIS_DATE_TIME.format(row.createdAt).replace(',', ''),
        row.user ? `${row.user.firstName} ${row.user.lastName}` : 'Système',
        row.user?.email ?? '',
        row.action,
        row.entity,
        row.entityId ?? '',
        row.ip ?? '',
        compact(row.before),
        compact(row.after),
      ]),
    ];
    return `﻿${lines.map((line) => line.map(csvCell).join(';')).join('\r\n')}\r\n`;
  }
}

const PARIS_DATE_TIME = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

const compact = (value: unknown) => {
  const clean = forDisplay(value);
  return clean === null ? '' : JSON.stringify(clean);
};

/** Cellule CSV : guillemets doublés, et pas de formule (=, +, -, @) interprétée par le tableur. */
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[";\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
