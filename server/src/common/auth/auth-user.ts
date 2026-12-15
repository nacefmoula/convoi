import { Role } from '@prisma/client';

/** Utilisateur authentifié, attaché à chaque requête par JwtAuthGuard. */
export interface AuthUser {
  id: string;
  role: Role;
  driverId: string | null;
  deviceId: string | null;
  ip: string | null;
}
