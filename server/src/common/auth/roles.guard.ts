import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '@prisma/client';
import { AuthUser } from './auth-user';
import { ACCESS_KEY, Access } from './decorators';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const access = this.reflector.getAllAndOverride<Access | undefined>(ACCESS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (access?.kind === 'public') return true;

    const user: AuthUser = context.switchToHttp().getRequest<{ user: AuthUser }>().user;
    if (this.isAllowed(user, access)) return true;
    throw new ForbiddenException('Accès refusé pour votre rôle');
  }

  private isAllowed(user: AuthUser, access?: Access): boolean {
    if (access?.kind === 'authenticated') return true;
    if (access?.kind === 'driver') return user.role === Role.CONDUCTEUR && user.driverId !== null;
    if (user.role === Role.SUPER_ADMIN) return true;
    return access?.kind === 'roles' && access.roles.includes(user.role);
  }
}
