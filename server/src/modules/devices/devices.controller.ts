import { Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma, Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

const FIELDS = { id: true, name: true, platform: true, lastSeenAt: true, revokedAt: true, createdAt: true } satisfies Prisma.DeviceSelect;

@ApiTags('devices')
@ApiBearerAuth()
@Roles(Role.EXPLOITATION, Role.RH)
@Controller()
export class DevicesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get('drivers/:driverId/devices')
  list(@Param('driverId', ParseUUIDPipe) driverId: string) {
    return this.prisma.device.findMany({ where: { driverId }, select: FIELDS, orderBy: { createdAt: 'desc' } });
  }

  @Post('devices/:id/revoke')
  @HttpCode(200)
  async revoke(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    const before = await this.prisma.device.findUnique({ where: { id }, select: FIELDS });
    if (!before) throw new NotFoundException('Appareil introuvable');

    return this.prisma.$transaction(async (tx) => {
      const after = await tx.device.update({
        where: { id },
        data: { revokedAt: before.revokedAt ?? new Date() },
        select: FIELDS,
      });
      await tx.session.deleteMany({ where: { deviceId: id } });
      await this.audit.log({ actor, action: 'REVOKE', entity: 'Device', entityId: id, before, after }, tx);
      return after;
    });
  }
}
