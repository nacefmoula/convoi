import { ExecutionContext, SetMetadata, createParamDecorator } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthUser } from './auth-user';

export const ACCESS_KEY = 'access';

export type Access =
  | { kind: 'public' }
  | { kind: 'authenticated' }
  | { kind: 'driver' }
  | { kind: 'roles'; roles: Role[] };

const access = (value: Access) => SetMetadata(ACCESS_KEY, value);

/** Route sans authentification. */
export const Public = () => access({ kind: 'public' });
/** Tout utilisateur connecté. */
export const Authenticated = () => access({ kind: 'authenticated' });
/** Routes « /me » du conducteur : interdites aux autres rôles, SUPER_ADMIN compris. */
export const DriverOnly = () => access({ kind: 'driver' });
/**
 * Rôles autorisés. Le SUPER_ADMIN l'est toujours.
 * Une route sans aucun de ces décorateurs est réservée au SUPER_ADMIN.
 */
export const Roles = (...roles: Role[]) => access({ kind: 'roles', roles });

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext) => context.switchToHttp().getRequest<{ user: AuthUser }>().user,
);
