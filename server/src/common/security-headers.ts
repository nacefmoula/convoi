import type { NextFunction, Request, Response } from 'express';

/**
 * Ce que le navigateur a le droit de charger dans le back-office : lui-même, ses fichiers affichés (blob:) et le fond de carte.
 * `style-src 'unsafe-inline'` : Ant Design écrit ses styles dans la page. Aucun script extérieur, aucune mise en cadre par un autre site.
 */
const POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://tile.openstreetmap.org",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "frame-src 'self' blob:",
  "object-src 'self' blob:", // lecteur PDF du navigateur
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/** En-têtes de sécurité de toutes les réponses. `https` : en production seulement (un poste de développement est en http). */
export function securityHeaders({ https }: { https: boolean }) {
  return (request: Request, response: Response, next: NextFunction) => {
    response.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      // Le fond de carte d'OpenStreetMap exige de connaître le site appelant : l'origine seule est transmise
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'same-origin',
    });
    // Données du personnel et des clients : le navigateur n'en garde rien sur le disque d'un poste partagé
    if (request.path.startsWith('/api')) response.set('Cache-Control', 'no-store');
    if (https) response.set('Strict-Transport-Security', 'max-age=31536000');
    if (!request.path.startsWith('/docs')) response.set('Content-Security-Policy', POLICY); // Swagger (développement) a ses propres scripts
    next();
  };
}
