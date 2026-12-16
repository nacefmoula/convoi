import { Global, Module } from '@nestjs/common';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';
import { LocalStorageService, StorageService } from './storage.service';

@Global()
@Module({
  controllers: [FilesController],
  providers: [FilesService, { provide: StorageService, useClass: LocalStorageService }],
  exports: [FilesService],
})
export class FilesModule {}
