import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { buffer } from 'node:stream/consumers';
import { AuthUser } from '../../common/auth/auth-user';
import { canReadLeaseDocuments, isLeaseDocument } from '../../common/lease';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from './storage.service';
import { UploadedFileData, detectFileType } from './upload';

export interface FileOps {
  add(upload: UploadedFileData, options?: { ownerDriverId?: string; imageOnly?: boolean }): Promise<string>;
  remove(fileId: string | null | undefined): Promise<void>;
}

const LINKS = {
  driverDocument: { select: { id: true } },
  driverPhoto: { select: { id: true } },
  vehicleDocument: { select: { id: true, type: true } },
  truckPhoto: { select: { id: true } },
  trailerPhoto: { select: { id: true } },
  inspectionPhoto: { select: { id: true } },
  inspectionSignature: { select: { id: true } },
  waybillPage: { select: { id: true } },
  invoicePdf: { select: { id: true } },
  contractFile: { select: { id: true } },
  alert: { select: { id: true } },
  breakdown: { select: { id: true } },
  expenseReceipt: { select: { id: true } },
  equipmentControl: { select: { id: true } },
  reminderLetter: { select: { id: true } },
  chargeReceipt: { select: { id: true } },
} satisfies Prisma.FileAssetInclude;

@Injectable()
export class FilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  /**
   * Transaction qui manipule des fichiers : en cas d'échec rien ne reste sur le disque,
   * et les anciens fichiers ne sont effacés qu'une fois la base à jour.
   */
  async transaction<T>(actor: AuthUser, work: (tx: Prisma.TransactionClient, files: FileOps) => Promise<T>): Promise<T> {
    const written: string[] = [];
    const removed: string[] = [];
    let result: T;
    try {
      result = await this.prisma.$transaction((tx) =>
        work(tx, {
          add: async (upload, options = {}) => {
            const { mimeType, extension } = detectFileType(upload.buffer, options.imageOnly ?? false);
            const storageKey = `${new Date().getFullYear()}/${randomUUID()}.${extension}`;
            await this.storage.save(storageKey, upload.buffer);
            written.push(storageKey);
            const asset = await tx.fileAsset.create({
              data: {
                storageKey,
                mimeType,
                originalName: Array.from(upload.originalname).slice(0, 200).join(''), // par caractère : un emoji compte pour deux codes et ne se coupe pas
                sizeBytes: upload.size,
                uploadedById: actor.id,
                ownerDriverId: options.ownerDriverId,
              },
            });
            return asset.id;
          },
          remove: async (fileId) => {
            if (!fileId) return;
            const asset = await tx.fileAsset.delete({ where: { id: fileId } });
            removed.push(asset.storageKey);
          },
        }),
        { timeout: 30_000, maxWait: 15_000 }, // un état des lieux enregistre de nombreuses photos
      );
    } catch (error) {
      await Promise.all(written.map((key) => this.storage.delete(key)));
      throw error;
    }
    // Après validation seulement : un échec ici ne doit pas toucher aux nouveaux fichiers
    await Promise.all(removed.map((key) => this.storage.delete(key)));
    return result;
  }

  /** Contenu complet, pour un usage interne (annexes de facture) : ne contrôle pas les droits. */
  async content(storageKey: string): Promise<Buffer> {
    return buffer(await this.storage.read(storageKey));
  }

  async open(id: string, user: AuthUser) {
    const asset = await this.prisma.fileAsset.findUnique({ where: { id }, include: LINKS });
    if (!asset) throw new NotFoundException('Fichier introuvable');
    if (!canRead(user, asset)) throw new ForbiddenException('Accès refusé à ce fichier');
    return { asset, stream: await this.storage.read(asset.storageKey) };
  }
}

/** Refusé par défaut : chaque nouveau type de fichier doit être autorisé ici. */
function canRead(user: AuthUser, file: Prisma.FileAssetGetPayload<{ include: typeof LINKS }>): boolean {
  if (user.role === Role.SUPER_ADMIN) return true;
  const vehiclePhoto = Boolean(file.truckPhoto || file.trailerPhoto);
  if (user.role === Role.CONDUCTEUR) {
    return vehiclePhoto || (user.driverId !== null && file.ownerDriverId === user.driverId);
  }
  if (file.driverDocument || file.driverPhoto) return user.role === Role.RH || user.role === Role.EXPLOITATION;
  // Contrat de location : comme l'écran LLD / LOA (parc et compta), jamais l'exploitation
  if (file.vehicleDocument && isLeaseDocument(file.vehicleDocument.type)) return canReadLeaseDocuments(user.role);
  if (file.vehicleDocument || vehiclePhoto || file.inspectionPhoto || file.inspectionSignature || file.breakdown || file.equipmentControl) {
    return user.role === Role.PARC || user.role === Role.EXPLOITATION;
  }
  if (file.alert) return user.role === Role.EXPLOITATION; // photos d'un SOS
  if (file.waybillPage) return user.role === Role.EXPLOITATION || user.role === Role.COMPTA;
  if (file.invoicePdf || file.contractFile || file.expenseReceipt || file.reminderLetter || file.chargeReceipt) return user.role === Role.COMPTA;
  return false;
}
