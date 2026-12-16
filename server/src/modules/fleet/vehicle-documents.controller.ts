import { Body, Controller, Delete, HttpCode, Param, ParseUUIDPipe, Patch, UploadedFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { SingleFile, UploadedFileData } from '../files/upload';
import { UpdateVehicleDocumentDto } from './fleet.dto';
import { VehicleDocumentsService } from './vehicle-documents.service';

@ApiTags('vehicle-documents')
@ApiBearerAuth()
@Roles(Role.PARC)
@Controller('vehicle-documents')
export class VehicleDocumentsController {
  constructor(private readonly documents: VehicleDocumentsService) {}

  @Patch(':id')
  @SingleFile()
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateVehicleDocumentDto,
    @UploadedFile() file: UploadedFileData | undefined,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.documents.update(id, dto, file, actor);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.documents.remove(id, actor);
  }
}
