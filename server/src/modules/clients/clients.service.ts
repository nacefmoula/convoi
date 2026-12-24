import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthUser } from '../../common/auth/auth-user';
import { toDate } from '../../common/dates';
import { requestKey } from '../../common/resend';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { FilesService } from '../files/files.service';
import { UploadedFileData } from '../files/upload';
import { CreateClientDto, CreateContractDto, ListClientsDto, UpdateClientDto, UpdateContractDto } from './clients.dto';

@Injectable()
export class ClientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
  ) {}

  list({ search, includeInactive }: ListClientsDto) {
    const contains = { contains: search, mode: 'insensitive' as const };
    return this.prisma.client.findMany({
      where: {
        ...(includeInactive ? {} : { isActive: true }),
        ...(search ? { OR: [{ name: contains }, { city: contains }] } : {}),
      },
      orderBy: { name: 'asc' },
    });
  }

  async get(id: string) {
    const client = await this.prisma.client.findUnique({
      where: { id },
      include: { contracts: { orderBy: { startDate: 'desc' } } },
    });
    if (!client) throw new NotFoundException('Client introuvable');
    return client;
  }

  create({ requestId, ...dto }: CreateClientDto, actor: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const key = await requestKey(tx, requestId, actor);
      const known = key && (await tx.client.findUnique({ where: { requestId: key } }));
      if (known) return known;
      const client = await tx.client.create({ data: { ...dto, requestId: key } });
      await this.audit.log({ actor, action: 'CREATE', entity: 'Client', entityId: client.id, after: client }, tx);
      return client;
    });
  }

  update(id: string, dto: UpdateClientDto, actor: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.client.findUnique({ where: { id } });
      if (!before) throw new NotFoundException('Client introuvable');
      const after = await tx.client.update({ where: { id }, data: dto });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Client', entityId: id, before, after }, tx);
      return after;
    });
  }

  /** Un client qui a un historique ne se supprime pas : on le désactive. */
  async remove(id: string, actor: AuthUser) {
    const before = await this.prisma.client.findUnique({
      where: { id },
      include: { _count: { select: { contracts: true, missions: true, waybills: true, quotes: true, invoices: true } } },
    });
    if (!before) throw new NotFoundException('Client introuvable');
    if (Object.values(before._count).some(Boolean)) {
      throw new ConflictException('Ce client a un historique : désactivez-le (isActive = false)');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.client.delete({ where: { id } });
      await this.audit.log({ actor, action: 'DELETE', entity: 'Client', entityId: id, before }, tx);
    });
  }

  // ---------- contrats ----------

  listContracts(clientId?: string) {
    return this.prisma.contract.findMany({
      where: { clientId },
      include: { client: { select: { id: true, name: true } } },
      orderBy: { startDate: 'desc' },
    });
  }

  async createContract({ file: _file, ...dto }: CreateContractDto, file: UploadedFileData | undefined, actor: AuthUser) {
    const startDate = toDate(dto.startDate) as Date;
    const endDate = toDate(dto.endDate);
    this.checkPeriod(startDate, endDate);
    if (!(await this.prisma.client.count({ where: { id: dto.clientId, isActive: true } }))) {
      throw new NotFoundException('Client introuvable');
    }
    return this.files.transaction(actor, async (tx, files) => {
      const fileId = file && (await files.add(file));
      const contract = await tx.contract.create({ data: { ...dto, startDate, endDate, fileId } });
      await this.audit.log({ actor, action: 'CREATE', entity: 'Contract', entityId: contract.id, after: contract }, tx);
      return contract;
    });
  }

  async updateContract(
    id: string,
    { file: _file, ...dto }: UpdateContractDto,
    file: UploadedFileData | undefined,
    actor: AuthUser,
  ) {
    const before = await this.prisma.contract.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Contrat introuvable');
    const startDate = toDate(dto.startDate) ?? undefined;
    const endDate = toDate(dto.endDate);
    this.checkPeriod(startDate ?? before.startDate, endDate === undefined ? before.endDate : endDate);
    return this.files.transaction(actor, async (tx, files) => {
      const fileId = file && (await files.add(file));
      const after = await tx.contract.update({ where: { id }, data: { ...dto, startDate, endDate, fileId } });
      if (fileId) await files.remove(before.fileId);
      await this.audit.log({ actor, action: 'UPDATE', entity: 'Contract', entityId: id, before, after }, tx);
      return after;
    });
  }

  /** Refusé s'il sert déjà à une lettre de voiture ou à une facture. */
  async removeContract(id: string, actor: AuthUser) {
    const before = await this.prisma.contract.findUnique({
      where: { id },
      include: { _count: { select: { waybills: true, invoices: true } } },
    });
    if (!before) throw new NotFoundException('Contrat introuvable');
    if (before._count.waybills || before._count.invoices) {
      throw new ConflictException('Contrat déjà utilisé : renseignez plutôt sa date de fin');
    }
    await this.files.transaction(actor, async (tx, files) => {
      await tx.contract.delete({ where: { id } });
      await files.remove(before.fileId);
      await this.audit.log({ actor, action: 'DELETE', entity: 'Contract', entityId: id, before }, tx);
    });
  }

  private checkPeriod(start: Date, end: Date | null | undefined) {
    if (end && end < start) throw new BadRequestException('La fin du contrat précède son début');
  }
}
