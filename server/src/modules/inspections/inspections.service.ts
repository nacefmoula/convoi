import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PhotoPosition, Prisma, Truck } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { lockRows } from '../../common/lock';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { FilesService } from '../files/files.service';
import { UploadedFileData } from '../files/upload';
import { SettingsService } from '../settings/settings.service';
import { CreateInspectionDto, ListInspectionsDto } from './inspections.dto';
import { checkMileage } from './mileage';

/** Champ du formulaire => emplacement de la photo, et nombre maximal. */
export const PHOTO_FIELDS = {
  front: { position: PhotoPosition.FRONT, max: 1, required: true },
  rear: { position: PhotoPosition.REAR, max: 1, required: true },
  left: { position: PhotoPosition.LEFT, max: 1, required: true },
  right: { position: PhotoPosition.RIGHT, max: 1, required: true },
  damage: { position: PhotoPosition.DAMAGE, max: 10, required: false },
  other: { position: PhotoPosition.OTHER, max: 5, required: false },
};

export type InspectionFiles = Partial<Record<keyof typeof PHOTO_FIELDS | 'signature', UploadedFileData[]>>;

const INCLUDE = {
  driver: { select: { id: true, user: { select: { firstName: true, lastName: true } } } },
  truck: { select: { id: true, code: true } },
  trailer: { select: { id: true, code: true } },
  photos: { select: { id: true, position: true, fileId: true } },
} satisfies Prisma.InspectionInclude;

@Injectable()
export class InspectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  /** Seulement pour le camion ou la remorque de sa propre affectation. */
  async create(dto: CreateInspectionDto, uploads: InspectionFiles, user: AuthUser) {
    const driverId = user.driverId!;
    const key = dto.requestId && `${driverId}:${dto.requestId}`;
    const known = () => this.prisma.inspection.findUnique({ where: { requestId: key }, select: { id: true } });
    const sent = key && (await known());
    if (sent) return this.get(sent.id);
    const assignment = await this.prisma.assignment.findFirst({
      // Un état des lieux de retour reste possible le lendemain de la fin
      where: {
        id: dto.assignmentId,
        driverId,
        status: { not: 'CANCELLED' },
        endAt: { gt: new Date(Date.now() - 86_400_000) },
      },
      include: { truck: true },
    });
    if (!assignment) throw new NotFoundException('Affectation introuvable ou terminée');

    const isTruck = dto.target === 'truck';
    if (!isTruck && !assignment.trailerId) throw new BadRequestException('Aucune remorque sur cette affectation');

    const checklist = await this.checklist(dto.target, dto.checklist);
    const signature = uploads.signature?.[0];
    if (!signature) throw new BadRequestException('La signature est obligatoire');
    for (const [field, { required }] of Object.entries(PHOTO_FIELDS)) {
      if (required && !uploads[field as keyof typeof PHOTO_FIELDS]?.length) {
        throw new BadRequestException(`Photo obligatoire manquante : ${field}`);
      }
    }
    if (dto.hasDamage && !uploads.damage?.length) {
      throw new BadRequestException('Un dégât est signalé : ajoutez au moins une photo du dégât');
    }
    if (isTruck && dto.mileageKm === undefined) throw new BadRequestException('Le kilométrage est obligatoire');

    const save = this.files.transaction(user, async (tx, files) => {
      // Relu sous verrou : le parc a pu corriger le compteur entre-temps
      if (isTruck) await lockRows(tx, 'Truck', [assignment.truckId]);
      const before = await tx.truck.findUniqueOrThrow({ where: { id: assignment.truckId } });
      const unusual = isTruck && checkMileage(before.mileageKm, dto.mileageKm!, dto.mileageConfirmed);

      const keep = (upload: UploadedFileData) => files.add(upload, { ownerDriverId: driverId, imageOnly: true });
      const signatureId = await keep(signature);
      const photos: { position: PhotoPosition; fileId: string }[] = [];
      for (const [field, { position }] of Object.entries(PHOTO_FIELDS)) {
        for (const upload of uploads[field as keyof typeof PHOTO_FIELDS] ?? []) {
          photos.push({ position, fileId: await keep(upload) });
        }
      }

      const inspection = await tx.inspection.create({
        data: {
          assignmentId: assignment.id,
          driverId,
          truckId: isTruck ? assignment.truckId : null,
          trailerId: isTruck ? null : assignment.trailerId,
          type: dto.type,
          mileageKm: isTruck ? dto.mileageKm : null,
          fuelPercent: isTruck ? dto.fuelPercent : null,
          adBluePercent: isTruck ? dto.adBluePercent : null,
          checklist,
          hasDamage: dto.hasDamage ?? false,
          comment: dto.comment,
          requestId: key,
          signatureId,
          signedAt: new Date(),
          photos: { create: photos },
        },
      });
      if (isTruck) {
        const truck = await tx.truck.update({ where: { id: assignment.truckId }, data: { mileageKm: dto.mileageKm } });
        const entry = { entity: 'Truck', entityId: truck.id, before, after: truck };
        await this.audit.log({ actor: user, action: 'UPDATE', ...entry }, tx);
        if (unusual) await this.warnParc(tx, before, dto.mileageKm!, user);
      }
      await this.audit.log(
        { actor: user, action: 'CREATE', entity: 'Inspection', entityId: inspection.id, after: inspection },
        tx,
      );
      return inspection.id;
    });
    const id = await save.catch(async (error: unknown) => {
      if (key && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return (await known())!.id; // deux envois en même temps
      throw error;
    });
    return this.get(id);
  }

  /** Relevé inhabituel mais confirmé : le parc vérifie, et corrige la fiche du camion si besoin. */
  private async warnParc(tx: Prisma.TransactionClient, truck: Truck, entered: number, user: AuthUser) {
    const km = (n: number) => `${n.toLocaleString('fr-FR')} km`;
    const driver = await tx.user.findUniqueOrThrow({ where: { id: user.id }, select: { firstName: true, lastName: true } });
    const alert = await tx.alert.create({
      data: {
        type: 'MILEAGE',
        title: `Kilométrage inhabituel — ${truck.code}`,
        description: `${driver.firstName} ${driver.lastName} a confirmé ${km(entered)} ; relevé précédent : ${km(truck.mileageKm)}`,
        truckId: truck.id,
        driverId: user.driverId,
      },
    });
    await this.audit.log({ actor: user, action: 'CREATE', entity: 'Alert', entityId: alert.id, after: alert }, tx);
  }

  async list(query: ListInspectionsDto) {
    const { page, pageSize, ...where } = query;
    const [items, total] = await this.prisma.$transaction([
      this.prisma.inspection.findMany({
        where,
        include: INCLUDE, omit: { requestId: true },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.inspection.count({ where }),
    ]);
    return { items, total, page, pageSize };
  }

  async get(id: string) {
    const inspection = await this.prisma.inspection.findUnique({ where: { id }, include: INCLUDE, omit: { requestId: true } });
    if (!inspection) throw new NotFoundException('État des lieux introuvable');
    return inspection;
  }

  /** Tous les points de la liste paramétrée doivent être renseignés, et eux seuls. */
  private async checklist(target: 'truck' | 'trailer', json: string) {
    const items = (await this.settings.checklists())[target];
    let answers: unknown;
    try {
      answers = JSON.parse(json);
    } catch {
      throw new BadRequestException('checklist : JSON invalide');
    }
    const byCode = new Map<string, boolean>();
    if (Array.isArray(answers)) {
      for (const answer of answers as ({ code?: unknown; ok?: unknown } | null)[]) {
        if (typeof answer?.code === 'string' && typeof answer.ok === 'boolean') byCode.set(answer.code, answer.ok);
      }
    }
    const complete = Array.isArray(answers) && answers.length === items.length && items.every((i) => byCode.has(i.code));
    if (!complete) {
      throw new BadRequestException(`checklist : répondez à chaque point (${items.map((i) => i.code).join(', ')})`);
    }
    return items.map((item) => ({ code: item.code, label: item.label, ok: byCode.get(item.code)! }));
  }
}
