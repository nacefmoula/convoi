import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { ListPennylaneDto, SendToPennylaneDto } from './pennylane.dto';
import { PennylaneSettingsDto } from './pennylane-settings';
import { PennylaneService } from './pennylane.service';

/** Liaison Pennylane, sens unique : COMPTA et SUPER_ADMIN ; activation et réglages par l'administrateur seulement. */
@ApiTags('pennylane')
@ApiBearerAuth()
@Roles(Role.COMPTA)
@Controller('pennylane')
export class PennylaneController {
  constructor(private readonly pennylane: PennylaneService) {}

  /** `available: false` sans jeton : l'écran masque tout le module. */
  @Get('status')
  status() {
    return this.pennylane.status();
  }

  @Get('documents')
  list(@Query() query: ListPennylaneDto) {
    return this.pennylane.list(query);
  }

  /** « Tester la connexion » : lecture seule. */
  @Post('test')
  @HttpCode(200)
  test() {
    return this.pennylane.test();
  }

  @Put('settings')
  @Roles(Role.SUPER_ADMIN)
  settings(@Body() dto: PennylaneSettingsDto, @CurrentUser() actor: AuthUser) {
    return this.pennylane.setSettings(dto, actor);
  }

  @Post('send')
  @HttpCode(200)
  send(@Body() dto: SendToPennylaneDto, @CurrentUser() actor: AuthUser) {
    return this.pennylane.send(dto, actor);
  }

  @Post('run')
  @HttpCode(200)
  run() {
    return this.pennylane.runNow();
  }

  @Post('payments/refresh')
  @HttpCode(200)
  payments() {
    return this.pennylane.refreshPayments();
  }

  @Post('items/:id/retry')
  @HttpCode(200)
  retry(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.pennylane.retry(id, actor);
  }
}
