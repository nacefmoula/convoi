import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Expense, ExpenseStatus, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { addDays, toDate, today } from '../../common/dates';
import { lockRows } from '../../common/lock';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { FilesService } from '../files/files.service';
import { UploadedFileData } from '../files/upload';
import { ExpenseCategoriesService } from './expense-categories.service';
import { CreateExpenseDto, ListExpensesDto } from './expenses.dto';

const ENTITY = 'Expense';
const MAX_AGE_DAYS = 365;

const INCLUDE = {
  driver: { select: { id: true, user: { select: { firstName: true, lastName: true } } } },
  decidedBy: { select: { firstName: true, lastName: true } },
} satisfies Prisma.ExpenseInclude;

const FOR_DRIVER = { decidedById: true, requestId: true } satisfies Prisma.ExpenseOmit;

/** En attente → validée ou refusée ; validée → remboursée. Aucun retour en arrière. */
@Injectable()
export class ExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
    private readonly categories: ExpenseCategoriesService,
  ) {}

  // ---------- conducteur ----------

  async mine(driverId: string) {
    return this.categories.decorate(
      await this.prisma.expense.findMany({ where: { driverId }, omit: FOR_DRIVER, orderBy: [{ spentAt: 'desc' }, { createdAt: 'desc' }], take: 200 }),
    );
  }

  async create({ file: _file, spentAt, requestId, comment, category: categoryCode, ...dto }: CreateExpenseDto, receipt: UploadedFileData, user: AuthUser) {
    const driverId = user.driverId!;
    const day = toDate(spentAt)!;
    if (day > today()) throw new BadRequestException('La date de la dépense est dans le futur');
    if (day < addDays(today(), -MAX_AGE_DAYS)) throw new BadRequestException('Cette dépense a plus d’un an : contactez le bureau');

    if (dto.vatAmount != null && dto.vatAmount > dto.amountTtc) throw new BadRequestException('La TVA dépasse le montant TTC de la note');

    const key = requestId && `${driverId}:${requestId}`;
    const known = async () => {
      const expense = await this.prisma.expense.findUnique({ where: { requestId: key }, omit: FOR_DRIVER });
      return expense && (await this.categories.decorate([expense]))[0];
    };
    const sent = key && (await known());
    if (sent) return sent;
    const category = await this.categories.resolve(categoryCode);
    try {
      return await this.files.transaction(user, async (tx, files) => {
        const receiptId = await files.add(receipt, { ownerDriverId: driverId, imageOnly: true });
        const { decidedById: _decidedById, requestId: _requestId, ...created } = await tx.expense.create({
          data: { ...dto, ...category, comment: comment?.trim() || null, driverId, spentAt: day, receiptId, requestId: key },
        });
        await this.audit.log({ actor: user, action: 'CREATE', entity: ENTITY, entityId: created.id, after: created }, tx);
        return (await this.categories.decorate([created]))[0];
      });
    } catch (error) {
      // Deux envois de la même note en même temps
      if (key && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return (await known())!;
      throw error;
    }
  }

  // ---------- comptabilité ----------

  async list({ page, pageSize, q, ...filters }: ListExpensesDto) {
    const contains = q ? { contains: q, mode: 'insensitive' as const } : undefined;
    const where: Prisma.ExpenseWhereInput = {
      ...filters,
      driver: contains && { user: { OR: [{ firstName: contains }, { lastName: contains }] } },
    };
    const [items, total, sum] = await this.prisma.$transaction([
      this.prisma.expense.findMany({
        where,
        include: INCLUDE,
        // À traiter : la plus ancienne d'abord
        orderBy: filters.status === 'PENDING' || filters.status === 'APPROVED' ? { createdAt: 'asc' } : { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.expense.count({ where }),
      this.prisma.expense.aggregate({ where, _sum: { amountTtc: true } }),
    ]);
    return { items: await this.categories.decorate(items), total, totalTtc: sum._sum.amountTtc ?? '0', page, pageSize };
  }

  async get(id: string) {
    const expense = await this.prisma.expense.findUnique({ where: { id }, include: INCLUDE });
    if (!expense) throw new NotFoundException('Note de frais introuvable');
    return (await this.categories.decorate([expense]))[0];
  }

  async approve(id: string, actor: AuthUser, vatAmount?: number | null) {
    if (vatAmount != null) {
      const { amountTtc } = await this.get(id);
      if (new Prisma.Decimal(vatAmount).gt(amountTtc)) throw new BadRequestException('La TVA dépasse le montant TTC de la note');
    }
    await this.move([id], 'PENDING', { status: 'APPROVED', ...decidedBy(actor), ...(vatAmount !== undefined && { vatAmount }) }, actor);
    return this.get(id);
  }

  async reject(id: string, rejectionReason: string, actor: AuthUser) {
    await this.move([id], 'PENDING', { status: 'REJECTED', rejectionReason, ...decidedBy(actor) }, actor);
    return this.get(id);
  }

  /** Une ou plusieurs notes à la fois : toutes, ou aucune. */
  async reimburse(ids: string[], actor: AuthUser) {
    const done = await this.move(ids, 'APPROVED', { status: 'REIMBURSED', reimbursedAt: new Date() }, actor);
    const total = done.reduce((sum, e) => sum.add(e.amountTtc), new Prisma.Decimal(0));
    return { count: done.length, totalTtc: total };
  }

  /** Change l'état sous verrou : deux personnes ne traitent pas la même note. */
  private move(ids: string[], from: ExpenseStatus, data: Prisma.ExpenseUncheckedUpdateInput, actor: AuthUser): Promise<Expense[]> {
    return this.prisma.$transaction(async (tx) => {
      await lockRows(tx, 'Expense', ids);
      const before = await tx.expense.findMany({ where: { id: { in: ids } } });
      if (before.length !== ids.length) throw new NotFoundException('Note de frais introuvable');
      if (before.some((e) => e.status !== from)) {
        throw new ConflictException(from === 'PENDING' ? 'Cette note a déjà été traitée' : 'Seules les notes validées et pas encore remboursées peuvent l’être');
      }
      const done: Expense[] = [];
      for (const expense of before) {
        const after = await tx.expense.update({ where: { id: expense.id }, data });
        await this.audit.log({ actor, action: 'UPDATE', entity: ENTITY, entityId: expense.id, before: expense, after }, tx);
        done.push(after);
      }
      return done;
    });
  }
}

const decidedBy = (actor: AuthUser) => ({ decidedById: actor.id, decidedAt: new Date() });
