import { Controller, Get, Param, ParseUUIDPipe, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { AuthUser } from '../../common/auth/auth-user';
import { Authenticated, CurrentUser } from '../../common/auth/decorators';
import { FilesService } from './files.service';

@ApiTags('files')
@ApiBearerAuth()
@Controller('files')
export class FilesController {
  constructor(private readonly files: FilesService) {}

  /** Les droits dépendent de l'élément auquel le fichier est rattaché. */
  @Get(':id')
  @Authenticated()
  async download(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { asset, stream } = await this.files.open(id, user);
    response.set({ 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=0' });
    const name = encodeURIComponent(asset.originalName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
    return new StreamableFile(stream, {
      type: asset.mimeType,
      length: asset.sizeBytes,
      disposition: `inline; filename*=UTF-8''${name}`,
    });
  }
}
