import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, SosNature } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { isPlausible } from '../../common/gps-distance';
import { lockRows } from '../../common/lock';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { FilesService } from '../files/files.service';
import { UploadedFileData } from '../files/upload';
import { CreateSosDto } from './alerts.dto';

export const MAX_SOS_PHOTOS = 10;

const LABELS: Record<SosNature, string> = {
  ACCIDENT: 'Accident',
  AGRESSION: 'Agression',
  PANNE: 'Panne',
  MALAISE: 'Malaise',
  AUTRE: 'Autre urgence',
};

/** Ce que voit le conducteur : où en est son appel, pas les notes du bureau. */
const FOR_DRIVER = {
  id: true,
  sosNature: true,
  status: true,
  createdAt: true,
  closedAt: true,
  photos: { select: { id: true } },
} satisfies Prisma.AlertSelect;

@Injectable()
export class SosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
  ) {}

  current(driverId: string) {
    return this.prisma.alert
      .findFirst({
        where: { driverId, type: 'SOS', status: { not: 'CLOSED' } },
        select: FOR_DRIVER,
        orderBy: { createdAt: 'desc' },
      })
      .then((sos) => ({ sos }));
  }

  /** Un SOS part toujours, même sans GPS (ou avec une position impossible) : on reprend alors la dernière position du service en cours. */
  async create({ nature, requestId, ...sent }: CreateSosDto, user: AuthUser) {
    const driverId = user.driverId!;
    if ((sent.latitude === undefined) !== (sent.longitude === undefined)) {
      throw new BadRequestException('Envoyez la latitude et la longitude, ou aucune des deux');
    }
    const known = sent.latitude !== undefined && sent.longitude !== undefined && isPlausible({ latitude: sent.latitude, longitude: sent.longitude });
    const { latitude, longitude } = known ? sent : {};
    const dedupeKey = requestId ? `sos:${driverId}:${requestId}` : null;
    const driver = await this.prisma.driver.findUniqueOrThrow({
      where: { id: driverId },
      select: {
        user: { select: { firstName: true, lastName: true } },
        dutySessions: {
          where: { status: { not: 'ENDED' } },
          select: {
            assignment: { select: { truck: { select: { code: true } } } },
            positions: { select: { latitude: true, longitude: true, recordedAt: true }, orderBy: { recordedAt: 'desc' }, take: 1 },
          },
        },
      },
    });
    const [duty] = driver.dutySessions;
    const last = latitude === undefined ? duty?.positions[0] : undefined;
    const time = last?.recordedAt.toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
    const description = [
      duty && `Camion ${duty.assignment.truck.code}`,
      latitude === undefined && (last ? `Position de ${time} (GPS indisponible)` : 'Position inconnue : appelez le conducteur'),
    ];

    try {
      return await this.prisma.$transaction(async (tx) => {
        const created = await tx.alert.create({
          data: {
            type: 'SOS',
            title: `SOS ${LABELS[nature]} — ${driver.user.firstName} ${driver.user.lastName}`,
            description: description.filter(Boolean).join('. ') || null,
            driverId,
            sosNature: nature,
            latitude: latitude ?? last?.latitude,
            longitude: longitude ?? last?.longitude,
            dedupeKey,
          },
        });
        await this.audit.log({ actor: user, action: 'CREATE', entity: 'Alert', entityId: created.id, after: created }, tx);
        return tx.alert.findUniqueOrThrow({ where: { id: created.id }, select: FOR_DRIVER });
      });
    } catch (error) {
      // Même demande renvoyée après une coupure de réseau : un seul SOS
      if (dedupeKey && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return this.prisma.alert.findUniqueOrThrow({ where: { dedupeKey }, select: FOR_DRIVER });
      }
      throw error;
    }
  }

  async addPhotos(id: string, photos: UploadedFileData[], user: AuthUser) {
    if (!photos.length) throw new BadRequestException('Aucune photo reçue (champ « photos »)');
    const driverId = user.driverId!;
    await this.files.transaction(user, async (tx, files) => {
      await lockRows(tx, 'Alert', [id]);
      const sos = await tx.alert.findFirst({
        where: { id, driverId, type: 'SOS' },
        select: { status: true, _count: { select: { photos: true } } },
      });
      if (!sos) throw new NotFoundException('SOS introuvable');
      if (sos.status === 'CLOSED') throw new ConflictException('Ce SOS est clos');
      if (sos._count.photos + photos.length > MAX_SOS_PHOTOS) {
        throw new BadRequestException(`${MAX_SOS_PHOTOS} photos au maximum`);
      }
      const added: string[] = [];
      for (const photo of photos) added.push(await files.add(photo, { ownerDriverId: driverId, imageOnly: true }));
      await tx.fileAsset.updateMany({ where: { id: { in: added } }, data: { alertId: id } });
      await this.audit.log({ actor: user, action: 'UPDATE', entity: 'Alert', entityId: id, after: { photosAdded: added } }, tx);
    });
    return this.prisma.alert.findUniqueOrThrow({ where: { id }, select: FOR_DRIVER });
  }
}
