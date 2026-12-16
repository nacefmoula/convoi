import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createReadStream } from 'node:fs';
import { access, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';

/** Stockage des fichiers. L'implémentation locale pourra être remplacée par un stockage S3. */
export abstract class StorageService {
  abstract save(key: string, content: Buffer): Promise<void>;
  abstract read(key: string): Promise<Readable>;
  abstract delete(key: string): Promise<void>;
}

@Injectable()
export class LocalStorageService extends StorageService {
  private readonly root: string;

  constructor(config: ConfigService) {
    super();
    this.root = resolve(config.get<string>('UPLOAD_DIR', 'uploads'));
  }

  async save(key: string, content: Buffer) {
    const path = this.path(key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content, { flag: 'wx' });
  }

  async read(key: string) {
    const path = this.path(key);
    await access(path).catch(() => {
      throw new NotFoundException('Fichier introuvable');
    });
    return createReadStream(path);
  }

  async delete(key: string) {
    await rm(this.path(key), { force: true });
  }

  private path(key: string): string {
    const path = resolve(this.root, key);
    if (!path.startsWith(this.root + sep)) throw new Error('Clé de stockage invalide');
    return path;
  }
}
