import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { session } from './api';
import { forgetSound, soundClosed } from './sound';
import type { Role, SessionUser } from './types';

const UserContext = createContext<SessionUser | null>(null);

/** Suit la session, y compris une déconnexion faite dans un autre onglet. */
export function AuthProvider({ children }: { children: (user: SessionUser | null) => ReactNode }) {
  const [user, setUser] = useState(() => session.get()?.user ?? null);
  const client = useQueryClient();

  useEffect(() => {
    const update = () => {
      const next = session.get()?.user ?? null;
      setUser((current) => {
        if (current?.id === next?.id && current?.role === next?.role) return current;
        // Aucune donnée ni filtre d'un compte ne reste pour le suivant
        client.clear();
        sessionStorage.clear();
        if (session.closed()) soundClosed(() => session.get() !== null);
        forgetSound();
        return next;
      });
    };
    window.addEventListener('convoi:session', update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener('convoi:session', update);
      window.removeEventListener('storage', update);
    };
  }, [client]);

  return <UserContext value={user}>{children(user)}</UserContext>;
}

export function useUser(): SessionUser {
  const user = useContext(UserContext);
  if (!user) throw new Error('Utilisateur non connecté');
  return user;
}

export const allowed = (user: SessionUser, roles: Role[]) => user.role === 'SUPER_ADMIN' || roles.includes(user.role);

/** Affichage seulement : les droits sont toujours vérifiés par l'API. */
export const useCan = (...roles: Role[]) => allowed(useUser(), roles);
