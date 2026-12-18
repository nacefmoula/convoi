import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, DriverOnly, Roles } from '../../common/auth/decorators';
import { UploadedFileData } from '../files/upload';
import { AskMaintenanceDto, CloseBreakdownDto, CloseRepairDto, CreateMaintenanceDto, DeclareBreakdownDto, ListRepairsDto } from './repairs.dto';
import { MAX_BREAKDOWN_PHOTOS, RepairsService } from './repairs.service';

@ApiTags('repairs')
@ApiBearerAuth()
@DriverOnly()
@Controller('me')
export class MyRepairsController {
  constructor(private readonly repairs: RepairsService) {}

  /** Mes déclarations de panne et mes demandes de maintenance. */
  @Get('repairs')
  mine(@CurrentUser() user: AuthUser) {
    return this.repairs.mine(user.driverId!);
  }

  @Post('breakdowns')
  @UseInterceptors(FilesInterceptor('photos', MAX_BREAKDOWN_PHOTOS, { limits: { fileSize: 10 * 1024 * 1024 } }))
  @ApiConsumes('multipart/form-data')
  declare(@Body() dto: DeclareBreakdownDto, @UploadedFiles() photos: UploadedFileData[] | undefined, @CurrentUser() user: AuthUser) {
    return this.repairs.declare(dto, photos ?? [], user);
  }

  @Post('maintenance-requests')
  ask(@Body() dto: AskMaintenanceDto, @CurrentUser() user: AuthUser) {
    return this.repairs.ask(dto, user);
  }
}

/** L'exploitation consulte ; seul le parc traite. */
@ApiTags('repairs')
@ApiBearerAuth()
@Roles(Role.PARC)
@Controller()
export class RepairsController {
  constructor(private readonly repairs: RepairsService) {}

  @Get('breakdowns')
  @Roles(Role.PARC, Role.EXPLOITATION)
  breakdowns(@Query() query: ListRepairsDto, @CurrentUser() user: AuthUser) {
    return this.repairs.breakdowns(query, user);
  }

  @Get('breakdowns/:id')
  @Roles(Role.PARC, Role.EXPLOITATION)
  breakdown(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.repairs.breakdown(id, user);
  }

  @Post('breakdowns/:id/take')
  @HttpCode(200)
  take(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.repairs.takeBreakdown(id, actor);
  }

  @Post('breakdowns/:id/close')
  @HttpCode(200)
  close(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CloseBreakdownDto, @CurrentUser() actor: AuthUser) {
    return this.repairs.closeBreakdown(id, dto, actor);
  }

  @Get('maintenance-requests')
  @Roles(Role.PARC, Role.EXPLOITATION)
  requests(@Query() query: ListRepairsDto, @CurrentUser() user: AuthUser) {
    return this.repairs.requests(query, user);
  }

  @Get('maintenance-requests/:id')
  @Roles(Role.PARC, Role.EXPLOITATION)
  request(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.repairs.request(id, user);
  }

  @Post('maintenance-requests')
  create(@Body() dto: CreateMaintenanceDto, @CurrentUser() actor: AuthUser) {
    return this.repairs.create(dto, actor);
  }

  @Post('maintenance-requests/:id/take')
  @HttpCode(200)
  takeRequest(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.repairs.handleRequest(id, undefined, actor);
  }

  @Post('maintenance-requests/:id/close')
  @HttpCode(200)
  closeRequest(@Param('id', ParseUUIDPipe) id: string, @Body() { resolution, costHtCents }: CloseRepairDto, @CurrentUser() actor: AuthUser) {
    return this.repairs.handleRequest(id, resolution, actor, costHtCents);
  }
}
