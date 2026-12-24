import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ExpenseCategory, ExpenseCategoryOption, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

const ENTITY = 'ExpenseCategoryOption';
const BUILT_IN = new Set<string>(Object.values(ExpenseCategory));
const sameLabel = (a: string, b: string) => a.trim().toLocaleLowerCase('fr') === b.trim().toLocaleLowerCase('fr');

/**
 * Catégories de frais proposées au conducteur. Les six d'origine se renomment et se désactivent ;
 * celles ajoutées dans les Paramètres aussi, et ne se suppriment que tant qu'aucune note ne les utilise.
 * Pour le résultat de gestion, une catégorie ajoutée s'ajoute aux coûts comme « Autre » (la note garde `category = AUTRE`), sauf si elle est
 * marquée « déjà comprise dans l'estimation » (`includedInEstimate` : un gazole pris à l'étranger est déjà dans le prix de revient).
 */
@Injectable()
export class ExpenseCategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Toutes les catégories, avec le nombre de notes de frais qui les utilisent. */
  async listAll() {
    const [options, expenses] = await Promise.all([
      this.prisma.expenseCategoryOption.findMany({ orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] }),
      this.prisma.expense.groupBy({ by: ['category', 'customCategoryId'], _count: true }),
    ]);
    const used = (option: ExpenseCategoryOption) =>
      expenses
        .filter((e) => (option.system ? e.category === option.code && e.customCategoryId === null : e.customCategoryId === option.id))
        .reduce((sum, e) => sum + e._count, 0);
    return options.map((option) => ({ ...option, used: used(option) }));
  }

  /** Ce que l'application du conducteur propose : les catégories actives. */
  async listActive() {
    return this.prisma.expenseCategoryOption.findMany({
      where: { active: true },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      select: { code: true, label: true },
    });
  }

  /** Libellés à jour (renommage compris), par code de catégorie d'origine et par identifiant de catégorie ajoutée. */
  async labels() {
    const options = await this.prisma.expenseCategoryOption.findMany({ select: { id: true, code: true, label: true, system: true } });
    return {
      byCode: new Map(options.filter((o) => o.system).map((o) => [o.code, o.label])),
      byId: new Map(options.map((o) => [o.id, o.label])),
    };
  }

  /** Libellé affiché d'une note : sa catégorie ajoutée, sinon celle d'origine. */
  async decorate<T extends { category: ExpenseCategory; customCategoryId: string | null }>(items: T[]) {
    const { byCode, byId } = await this.labels();
    return items.map((item) => ({
      ...item,
      categoryLabel: (item.customCategoryId && byId.get(item.customCategoryId)) || byCode.get(item.category) || item.category,
    }));
  }

  /** Code envoyé par l'application → catégorie d'origine (et catégorie ajoutée). Refuse une catégorie inconnue ou désactivée. */
  async resolve(code: string, tx: Prisma.TransactionClient | PrismaService = this.prisma) {
    const option = await tx.expenseCategoryOption.findUnique({ where: { code } });
    if (!option) throw new BadRequestException('Catégorie de frais inconnue');
    if (!option.active) throw new BadRequestException(`La catégorie « ${option.label} » n’est plus proposée : choisissez-en une autre`);
    return option.system ? { category: code as ExpenseCategory, customCategoryId: null } : { category: ExpenseCategory.AUTRE, customCategoryId: option.id };
  }

  async create({ label, includedInEstimate }: { label: string; includedInEstimate?: boolean }, actor: AuthUser) {
    const name = label.trim();
    return this.prisma.$transaction(async (tx) => {
      const all = await tx.expenseCategoryOption.findMany();
      if (all.some((o) => sameLabel(o.label, name))) throw new ConflictException('Une catégorie porte déjà ce nom');
      const codes = new Set(all.map((o) => o.code));
      const base = 'X_' + name.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30);
      let code = base;
      for (let n = 2; codes.has(code); n++) code = `${base}_${n}`;
      const created = await tx.expenseCategoryOption.create({ data: { code, label: name, includedInEstimate, position: Math.max(0, ...all.map((o) => o.position)) + 1 } });
      await this.audit.log({ actor, action: 'CREATE', entity: ENTITY, entityId: created.id, after: created }, tx);
      return { ...created, used: 0 };
    });
  }

  async update(id: string, dto: { label?: string; active?: boolean; includedInEstimate?: boolean }, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      const all = await tx.expenseCategoryOption.findMany();
      const before = all.find((o) => o.id === id);
      if (!before) throw new NotFoundException('Catégorie introuvable');
      // Pour les six d'origine, c'est le prix de revient qui décide : il compte déjà carburant, péages, repas et hébergement
      if (before.system && dto.includedInEstimate !== undefined && dto.includedInEstimate !== before.includedInEstimate) {
        throw new ConflictException('Pour une catégorie d’origine, ce choix est fixé par le prix de revient');
      }
      const label = dto.label?.trim();
      if (label && all.some((o) => o.id !== id && sameLabel(o.label, label))) throw new ConflictException('Une catégorie porte déjà ce nom');
      if (dto.active === false && before.active && all.filter((o) => o.active).length === 1) {
        throw new ConflictException('Au moins une catégorie doit rester proposée aux conducteurs');
      }
      const after = await tx.expenseCategoryOption.update({ where: { id }, data: { label, active: dto.active, includedInEstimate: dto.includedInEstimate } });
      await this.audit.log({ actor, action: 'UPDATE', entity: ENTITY, entityId: id, before, after }, tx);
    });
    return (await this.listAll()).find((o) => o.id === id)!;
  }

  /** Jamais une catégorie utilisée, ni l'une des six d'origine : on la désactive. */
  async remove(id: string, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.expenseCategoryOption.findUnique({ where: { id } });
      if (!before) throw new NotFoundException('Catégorie introuvable');
      if (before.system || BUILT_IN.has(before.code)) throw new ConflictException('Cette catégorie d’origine ne se supprime pas : désactivez-la');
      if (await tx.expense.count({ where: { customCategoryId: id } })) {
        throw new ConflictException('Des notes de frais utilisent cette catégorie : désactivez-la plutôt que la supprimer');
      }
      await tx.expenseCategoryOption.delete({ where: { id } });
      await this.audit.log({ actor, action: 'DELETE', entity: ENTITY, entityId: id, before }, tx);
    });
  }
}
