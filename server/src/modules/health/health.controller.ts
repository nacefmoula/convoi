import { Controller, Get, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { constants } from 'node:fs';
import { access, mkdir, readFile, statfs } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Role } from '@prisma/client';
import { Public, Roles } from '../../common/auth/decorators';
import { isProduction } from '../../common/env';
import { PrismaService } from '../../prisma/prisma.service';

/** Au-delà, une sauvegarde quotidienne a été manquée. */
const LATE_HOURS = 26;
type BackupState = 'ok' | 'late' | 'none';

/** Place libre : en dessous, l'administrateur est prévenu (il faut 5 Go pour mettre à jour), puis plus rien ne s'enregistre. */
const LOW_DISK_BYTES = 8e9;
const FULL_DISK_BYTES = 2e8;
const freeBytes = async (folder: string) => {
  const { bavail, bsize } = await statfs(folder);
  return bavail * bsize;
};

@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);
  private readonly folder: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {
    this.folder = resolve(config.get<string>('UPLOAD_DIR', 'uploads'));
  }

  /**
   * L'API répond, la base et ses tables sont lisibles, et le dossier des fichiers accepte l'écriture (en production : le disque n'est pas
   * plein) ; sinon 503. Adresse publique (surveillance) : elle ne dit rien d'autre, le détail reste dans le journal du serveur.
   */
  @Get()
  @Public()
  async check() {
    try {
      await this.prisma.user.findFirst({ select: { id: true } });
      await mkdir(this.folder, { recursive: true });
      await access(this.folder, constants.W_OK);
      if (isProduction() && (await freeBytes(this.folder)) < FULL_DISK_BYTES) throw new Error('disque plein');
    } catch (error) {
      this.logger.error(`Contrôle de santé en échec : ${String(error)}`);
      throw new ServiceUnavailableException('Service indisponible');
    }
    return { status: 'ok' };
  }

  /** Sauvegardes et place sur le disque, pour l'administrateur (rien en démonstration). Un retard n'arrête pas le service. */
  @Get('backup')
  @Roles(Role.SUPER_ADMIN)
  async backup() {
    const file = this.config.get<string>('BACKUP_STATUS_FILE');
    if (!file) return { backup: null, diskLow: false };
    return { backup: await backupState(file), diskLow: (await freeBytes(this.folder)) < LOW_DISK_BYTES };
  }
}

interface BackupFile {
  local?: unknown;
  remote?: unknown;
  /** Le contrôle hebdomadaire a trouvé des copies abîmées sur le serveur, pas encore remplacées. */
  damaged?: unknown;
}

/** Fichier écrit par le service de sauvegarde après chaque réussite : dates de la dernière copie sur le serveur et hors du serveur. */
async function backupState(file: string): Promise<{ local: BackupState | 'damaged'; remote: BackupState | 'off' }> {
  const state = await readFile(file, 'utf8').then((text) => JSON.parse(text) as BackupFile).catch((): BackupFile => ({}));
  const age = (value: unknown): BackupState => {
    const at = typeof value === 'string' ? Date.parse(value) : Number.NaN;
    if (Number.isNaN(at)) return 'none';
    return Date.now() - at > LATE_HOURS * 3_600_000 ? 'late' : 'ok';
  };
  return { local: state.damaged === true ? 'damaged' : age(state.local), remote: state.remote === 'off' ? 'off' : age(state.remote) };
}
