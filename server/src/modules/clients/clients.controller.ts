import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UploadedFile } from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { SingleFile, UploadedFileData } from '../files/upload';
import { CreateClientDto, CreateContractDto, ListClientsDto, UpdateClientDto, UpdateContractDto } from './clients.dto';
import { ClientsService } from './clients.service';

/** Écriture : COMPTA. L'exploitation consulte, pour les missions et les lettres de voiture. */
@ApiTags('clients')
@ApiBearerAuth()
@Roles(Role.COMPTA)
@Controller()
export class ClientsController {
  constructor(private readonly clients: ClientsService) {}

  @Get('clients')
  @Roles(Role.COMPTA, Role.EXPLOITATION)
  list(@Query() query: ListClientsDto) {
    return this.clients.list(query);
  }

  @Get('clients/:id')
  @Roles(Role.COMPTA, Role.EXPLOITATION)
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.clients.get(id);
  }

  @Post('clients')
  create(@Body() dto: CreateClientDto, @CurrentUser() actor: AuthUser) {
    return this.clients.create(dto, actor);
  }

  @Patch('clients/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateClientDto, @CurrentUser() actor: AuthUser) {
    return this.clients.update(id, dto, actor);
  }

  @Delete('clients/:id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.clients.remove(id, actor);
  }

  @Get('contracts')
  @Roles(Role.COMPTA, Role.EXPLOITATION)
  @ApiQuery({ name: 'clientId', required: false })
  contracts(@Query('clientId', new ParseUUIDPipe({ optional: true })) clientId?: string) {
    return this.clients.listContracts(clientId);
  }

  @Post('contracts')
  @SingleFile()
  createContract(
    @Body() dto: CreateContractDto,
    @UploadedFile() file: UploadedFileData | undefined,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.clients.createContract(dto, file, actor);
  }

  @Patch('contracts/:id')
  @SingleFile()
  updateContract(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateContractDto,
    @UploadedFile() file: UploadedFileData | undefined,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.clients.updateContract(id, dto, file, actor);
  }

  @Delete('contracts/:id')
  @HttpCode(204)
  removeContract(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.clients.removeContract(id, actor);
  }
}
