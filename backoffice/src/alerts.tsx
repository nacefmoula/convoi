import { Gauge, IdCard, KeyRound, LocateOff, Siren, Truck, Wrench } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Tone } from './tokens';
import type { Alert, Role } from './types';

/** Mêmes règles que l'API : l'exploitation voit les alertes de documents, mais ne les clôture pas. */
const MANAGEABLE: Partial<Record<Role, string[]>> = {
  EXPLOITATION: ['SOS', 'GPS_LOST'],
  RH: ['DRIVER_DOCUMENT'],
  PARC: ['VEHICLE_DOCUMENT', 'MILEAGE', 'LEASE_END'],
};
/** Une panne se traite dans « Maintenance » : son alerte suit toute seule. */
export const isRepair = ({ breakdownId, maintenanceRequestId }: Alert) => !!(breakdownId || maintenanceRequestId);
export const canManage = (alert: Alert, role: Role) => !isRepair(alert) && (role === 'SUPER_ADMIN' || !!MANAGEABLE[role]?.includes(alert.type));

/** Page à ouvrir pour traiter l'alerte. */
export function alertTarget({ id, type, driverId, truck, vehicleDocument, costSheet, breakdownId, maintenanceRequestId }: Alert, role: Role): string | null {
  if (type === 'SOS') return `/carte?sos=${id}`;
  if (breakdownId) return `/maintenance?panne=${breakdownId}`;
  if (maintenanceRequestId) return `/maintenance?onglet=demandes&demande=${maintenanceRequestId}`;
  if (type === 'LEASE_END' && costSheet) return costSheet.truck ? `/camions/${costSheet.truck.id}?onglet=lld` : costSheet.trailer ? `/remorques/${costSheet.trailer.id}?onglet=lld` : null;
  if (truck) return `/camions/${truck.id}`;
  if (type === 'GPS_LOST') return '/carte?vue=LOST';
  if (vehicleDocument?.truck) return `/camions/${vehicleDocument.truck.id}`;
  if (vehicleDocument?.trailer) return `/remorques/${vehicleDocument.trailer.id}`;
  return driverId && role !== 'PARC' ? `/conducteurs/${driverId}` : null;
}

/** Icône et couleur de chaque type d'alerte : elles remplacent l'étiquette de type. */
const LOOK: Record<string, { icon: ReactNode; tone: Tone }> = {
  SOS: { icon: <Siren />, tone: 'sos' },
  DRIVER_DOCUMENT: { icon: <IdCard />, tone: 'gold' },
  VEHICLE_DOCUMENT: { icon: <Truck />, tone: 'blue' },
  GPS_LOST: { icon: <LocateOff />, tone: 'red' },
  BREAKDOWN: { icon: <Wrench />, tone: 'red' },
  MAINTENANCE_REQUEST: { icon: <Wrench />, tone: 'blue' },
  MILEAGE: { icon: <Gauge />, tone: 'gold' },
  LEASE_END: { icon: <KeyRound />, tone: 'gold' },
};
export const alertLook = ({ type }: Alert) => LOOK[type] ?? LOOK.SOS;

/** L'API écrit « Permis C+E — Marc Martin : échéance le … » : l'objet en titre, le reste en détail. */
export function splitAlert({ title, description }: Alert) {
  const [subject, ...rest] = title.split(' — ');
  return { subject, detail: [rest.join(' — ').replace(' : ', ', '), description].filter(Boolean).join('. ') };
}
