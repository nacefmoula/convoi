import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, DriverOnly } from '../../common/auth/decorators';
import { UploadedFileData } from '../files/upload';
import { CreateSosDto, SosPhotosDto } from './alerts.dto';
import { MAX_SOS_PHOTOS, SosService } from './sos.service';

/** Côté conducteur. Le bureau suit un SOS comme toute alerte (/alerts : prise en charge, clôture). */
@ApiTags('sos')
@ApiBearerAuth()
@DriverOnly()
@Controller('me/sos')
export class SosController {
  constructor(private readonly sos: SosService) {}

  /** SOS non clos du conducteur, ou null : sert à montrer « pris en charge ». */
  @Get('current')
  current(@CurrentUser() user: AuthUser) {
    return this.sos.current(user.driverId!);
  }

  /** Possible hors service. Aucune photo exigée. */
  @Post()
  create(@Body() dto: CreateSosDto, @CurrentUser() user: AuthUser) {
    return this.sos.create(dto, user);
  }

  @Post(':id/photos')
  @HttpCode(200)
  @UseInterceptors(FilesInterceptor('photos', MAX_SOS_PHOTOS, { limits: { fileSize: 10 * 1024 * 1024 } }))
  @ApiConsumes('multipart/form-data')
  addPhotos(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() _body: SosPhotosDto,
    @UploadedFiles() photos: UploadedFileData[] | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    return this.sos.addPhotos(id, photos ?? [], user);
  }
}
