import { BadRequestException, UseInterceptors, applyDecorators } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiPropertyOptional } from '@nestjs/swagger';
import { Allow } from 'class-validator';

export interface UploadedFileData {
  buffer: Buffer;
  originalname: string;
  size: number;
}

/** Réglages communs à tous les envois : 10 Mo par fichier. */
export const UPLOAD = {
  limits: { fileSize: 10 * 1024 * 1024 },
  defParamCharset: 'utf8', // noms de fichiers accentués
};

/** Un seul fichier, dans le champ « file », 10 Mo maximum. */
export const SingleFile = () =>
  applyDecorators(UseInterceptors(FileInterceptor('file', { ...UPLOAD, limits: { ...UPLOAD.limits, files: 1 } })), ApiConsumes('multipart/form-data'));

/** Base des formulaires avec fichier : sert à afficher le champ dans Swagger. */
export class WithFileDto {
  @Allow() @ApiPropertyOptional({ type: 'string', format: 'binary' })
  file?: unknown;
}

const startsWith = (buffer: Buffer, text: string, offset = 0) =>
  buffer.subarray(offset, offset + text.length).toString('latin1') === text;

/** Le type est lu dans le contenu : on ne fait pas confiance à ce qu'annonce le client. */
export function detectFileType(buffer: Buffer, imageOnly: boolean) {
  const types = [
    { mimeType: 'image/jpeg', extension: 'jpg', match: startsWith(buffer, '\xff\xd8\xff') },
    { mimeType: 'image/png', extension: 'png', match: startsWith(buffer, '\x89PNG\r\n\x1a\n') },
    { mimeType: 'image/webp', extension: 'webp', match: startsWith(buffer, 'RIFF') && startsWith(buffer, 'WEBP', 8) },
    { mimeType: 'application/pdf', extension: 'pdf', match: !imageOnly && startsWith(buffer, '%PDF-') },
  ];
  const type = types.find((t) => t.match);
  if (!type) {
    throw new BadRequestException(`Format non accepté (${imageOnly ? 'JPEG, PNG ou WEBP' : 'JPEG, PNG, WEBP ou PDF'})`);
  }
  return type;
}

export function requireFile(file: UploadedFileData | undefined): UploadedFileData {
  if (!file) throw new BadRequestException('Aucun fichier reçu (champ « file »)');
  return file;
}
