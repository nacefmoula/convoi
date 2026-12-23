import { Controller, Get, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { constants } from 'node:fs';
import { access, mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Public } from '../../common/auth/decorators';
import { PrismaService } from '../../prisma/prisma.service';

/** Au-delà, une sauvegarde quotidienne a été manquée. */
const LATE_HOURS = 26;
type BackupState = 'ok' | 'late' | 'none';

@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /**
   * L'API répond, la base est joignable et le dossier des fichiers accepte l'écriture ; sinon 503 (le détail reste dans le journal).
   * En production, l'état des sauvegardes est donné en plus : une sauvegarde en retard n'arrête pas le service.
   */
  @Get()
  @Public()
  async check() {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      const folder = resolve(this.config.get<string>('UPLOAD_DIR', 'uploads'));
      await mkdir(folder, { recursive: true });
      await access(folder, constants.W_OK);
    } catch (error) {
      this.logger.error(`Contrôle de santé en échec : ${error}`);
      throw new ServiceUnavailableException('Service indisponible');
    }
    const file = this.config.get<string>('BACKUP_STATUS_FILE');
    return { status: 'ok', ...(file ? { backup: await backupState(file) } : {}) };
  }
}

/** Fichier écrit par le service de sauvegarde après chaque réussite : dates de la dernière copie sur le serveur et hors du serveur. */
async function backupState(file: string): Promise<{ local: BackupState; remote: BackupState | 'off' }> {
  const state = await readFile(file, 'utf8').then((text) => JSON.parse(text) as Record<string, unknown>).catch(() => ({}) as Record<string, unknown>);
  const age = (value: unknown): BackupState => {
    const at = typeof value === 'string' ? Date.parse(value) : NaN;
    if (Number.isNaN(at)) return 'none';
    return Date.now() - at > LATE_HOURS * 3_600_000 ? 'late' : 'ok';
  };
  return { local: age(state.local), remote: state.remote === 'off' ? 'off' : age(state.remote) };
}
