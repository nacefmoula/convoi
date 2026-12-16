import { Body, Controller, Delete, Get, HttpCode, Param, ParseBoolPipe, ParseUUIDPipe, Patch, Post, Query, UploadedFile } from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, DriverOnly, Roles } from '../../common/auth/decorators';
import { SingleFile, UploadedFileData } from '../files/upload';
import { CreateDriverDocumentDto, ExpiringDto, UpdateDriverDocumentDto } from './documents.dto';
import { DocumentsService } from './documents.service';

@ApiTags('documents')
@ApiBearerAuth()
@Roles(Role.RH)
@Controller()
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Get('drivers/:driverId/documents')
  @Roles(Role.RH, Role.EXPLOITATION)
  @ApiQuery({ name: 'archived', required: false, type: Boolean })
  list(
    @Param('driverId', ParseUUIDPipe) driverId: string,
    @Query('archived', new ParseBoolPipe({ optional: true })) archived?: boolean,
  ) {
    return this.documents.list(driverId, archived);
  }

  @Get('driver-documents/expiring')
  @Roles(Role.RH, Role.EXPLOITATION)
  expiring(@Query() query: ExpiringDto) {
    return this.documents.expiring(query.days);
  }

  @Post('drivers/:driverId/documents')
  @SingleFile()
  create(
    @Param('driverId', ParseUUIDPipe) driverId: string,
    @Body() dto: CreateDriverDocumentDto,
    @UploadedFile() file: UploadedFileData | undefined,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.documents.create(driverId, dto, file, actor);
  }

  @Patch('driver-documents/:id')
  @SingleFile()
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDriverDocumentDto,
    @UploadedFile() file: UploadedFileData | undefined,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.documents.update(id, dto, file, actor);
  }

  @Delete('driver-documents/:id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.documents.remove(id, actor);
  }

  @Get('me/documents')
  @DriverOnly()
  mine(@CurrentUser() user: AuthUser) {
    return this.documents.list(user.driverId!);
  }
}
