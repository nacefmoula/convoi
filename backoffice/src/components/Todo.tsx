import { Alert as Notice, Button, Skeleton } from 'antd';

import { BookUp, CalendarClock, DatabaseBackup, Euro, Gauge, HandCoins, Hourglass, Package, Star, IdCard, Inbox, KeyRound, LocateOff, MailQuestion, Navigation, Palmtree, ReceiptEuro, Siren, Truck, Wrench } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api, useAction, useApi } from '../api';
import { useCan, useUser } from '../auth';
import { leaseLink } from '../alerts';
import { count, day, dateTime, driverName, euros, fromNow, period } from '../format';
import { APPOINTMENT_KIND, EXPENSE_CATEGORY, LEAVE_TYPE, SOS_NATURE } from '../labels';
import { lateDays } from '../invoices';
import { currentMonth, monthName, shiftMonth } from '../rating';
import type { Tone } from '../tokens';
import type { Alert, Appointment, BackupHealth, ChargeChecks, ExpensePage, ExpiringDocument, Leave, Mission, Page, PennylaneState, RatingMonth, ReminderList, Waybill } from '../types';
import AssignMissionModal from './AssignMissionModal';
import { dueLabel } from './DriverCells';
import { EmptyState, IconBadge, Section } from './ui';
import { useUnpaid } from './useUnpaid';

interface Task {
  key: string;
  icon: ReactNode;
  tone: Tone;
  title: string;
  detail: string;
  action: ReactNode;
}

/** Un document est « à traiter » s'il est expiré ou s'il expire dans les 30 jours. */
const SOON = 30;
const SHOWN = 8;

/**
 * Tout ce qui attend une action du rôle connecté, du plus urgent au moins urgent :
 * SOS, GPS coupé, lettres à affecter, documents expirés, missions sans conducteur, puis les échéances proches.
 */
export default function Todo() {
  const { role } = useUser();
  const exploitation = useCan('EXPLOITATION');
  const rh = useCan('RH');
  const parc = useCan('PARC');
  const compta = useCan('COMPTA');
  const { run, pending } = useAction();
  const [assigning, setAssigning] = useState<Mission | null>(null);
  const [all, setAll] = useState(false);

  const alerts = useApi<Page<Alert>>('/alerts', { params: { pageSize: 200 }, enabled: exploitation || parc || compta, every: 20 });
  const waybills = useApi<Page<Waybill>>('/waybills', { params: { status: 'TO_ASSIGN', pageSize: 200 }, enabled: exploitation, every: 30 });
  const documents = useApi<ExpiringDocument[]>('/driver-documents/expiring', { enabled: exploitation || rh, every: 60 });
  const missions = useApi<Page<Mission>>('/missions', { params: { status: 'DRAFT', pageSize: 200 }, enabled: exploitation, every: 30 });
  const leaves = useApi<Page<Leave>>('/leaves', { params: { status: 'PENDING', pageSize: 200 }, enabled: rh, every: 30 });
  // Rendez-vous dont la date est passée : la RH les clôture (effectué, absent, reporté)
  const overdue = useApi<Page<Appointment>>('/appointments', { params: { when: 'overdue', pageSize: 200 }, enabled: rh, every: 60 });
  // Notation du mois précédent : disponible dès le 1er du mois (jamais montrée à un autre rôle, l'API refuse)
  const previousMonth = shiftMonth(currentMonth(), -1);
  const toRate = useApi<RatingMonth>(`/ratings/month/${previousMonth}`, { enabled: rh, every: 120 });
  const expenses = useApi<ExpensePage>('/expenses', { params: { status: 'PENDING', pageSize: 200 }, enabled: compta, every: 30 });
  const approved = useApi<ExpensePage>('/expenses', { params: { status: 'APPROVED', pageSize: 1 }, enabled: compta, every: 30 });
  const unpaid = useUnpaid(compta);
  // Relances qui peuvent partir aujourd'hui : même donnée que la page « Relances »
  const reminders = useApi<ReminderList>('/reminders', { params: { view: 'ALL' }, enabled: compta, every: 60 });
  // Charges de la société sans justificatif, ou saisies deux fois
  const charges = useApi<ChargeChecks>('/charges/checks', { enabled: compta, every: 60 });
  // Documents que Pennylane a refusés (rien sans jeton)
  const pennylane = useApi<PennylaneState>('/pennylane/status', { enabled: compta, every: 60 });
  const refused = pennylane.data?.available ? pennylane.data.counts.ERROR : 0;
  // Production : une sauvegarde manquée doit se voir (l'API ne renvoie rien en démonstration)
  const server = useApi<{ backup: BackupHealth | null; diskLow: boolean }>('/health/backup', { enabled: role === 'SUPER_ADMIN', every: 300 }).data;
  const serverProblems = !server?.backup ? [] : [
    server.diskLow && 'Le disque du serveur est presque plein',
    server.backup.local === 'damaged' ? 'Des sauvegardes du serveur sont abîmées' : server.backup.local !== 'ok' && 'Aucune sauvegarde réussie depuis plus d’un jour',
    server.backup.remote === 'off' ? 'Aucune copie des sauvegardes hors du serveur' : server.backup.remote !== 'ok' && 'La copie des sauvegardes hors du serveur est en retard',
  ].filter((title) => title !== false);
  const reminderOf = (id: string) => reminders.data?.items.find((r) => r.id === id);

  const go = (to: string, label: string) => <Link to={to}><Button size="small">{label}</Button></Link>;
  const ofType = (...types: string[]) => alerts.data?.items.filter(({ type }) => types.includes(type)) ?? [];

  const documentTask = (d: ExpiringDocument): Task => ({
    key: d.id,
    icon: <IdCard />,
    tone: d.status === 'EXPIRED' ? 'red' : 'gold',
    title: dueLabel(d),
    detail: driverName(d.driver),
    action: go(`/conducteurs/${d.driver.id}?onglet=documents`, rh ? 'Renouveler' : 'Voir la fiche'),
  });
  const vehicleTask = (a: Alert): Task => {
    const { truck, trailer } = a.vehicleDocument!;
    return {
      key: a.id,
      icon: <Truck />,
      tone: a.daysLeft! < 0 ? 'red' : 'gold',
      title: `${a.title.split(' — ')[0]} ${a.daysLeft! < 0 ? 'expiré' : `J-${a.daysLeft}`}`,
      detail: `Véhicule ${(truck ?? trailer)?.code}`,
      action: go(`${truck ? '/camions' : '/remorques'}/${(truck ?? trailer)?.id}?onglet=documents`, parc ? 'Renouveler' : 'Voir la fiche'),
    };
  };
  const vehicles = ofType('VEHICLE_DOCUMENT').filter((a) => a.vehicleDocument && a.daysLeft != null && a.daysLeft <= SOON);

  const tasks: Task[] = [
    ...ofType('SOS').map((a): Task => ({
      key: a.id,
      icon: <Siren />,
      tone: 'sos',
      title: `SOS ${a.driver ? driverName(a.driver) : ''}`,
      detail: `${a.sosNature ? SOS_NATURE[a.sosNature] : 'Urgence'}, ${fromNow(a.createdAt)}${a.status === 'OPEN' ? '' : ', pris en charge'}`,
      action: a.status === 'OPEN'
        ? <Button size="small" danger type="primary" loading={pending} onClick={() => void run(() => api.post(`/alerts/${a.id}/take`), 'SOS pris en charge')}>Prendre en charge</Button>
        : go(`/carte?sos=${a.id}`, 'Suivre'),
    })),
    ...ofType('GPS_LOST').map((a): Task => ({
      key: a.id,
      icon: <LocateOff />,
      tone: 'red',
      title: 'GPS coupé',
      detail: `${driverName(a.driver)}, ${fromNow(a.createdAt)}`,
      action: go('/carte?vue=LOST', 'Voir sur la carte'),
    })),
    ...serverProblems.map((title): Task => ({
      key: title,
      icon: <DatabaseBackup />,
      tone: 'gold',
      title,
      detail: 'Prévenez la personne qui gère le serveur : guide de déploiement, partie « En cas de panne »',
      action: null,
    })),
    ...(waybills.data?.items ?? []).map((w): Task => ({
      key: w.id,
      icon: <Inbox />,
      tone: 'gold',
      title: `Lettre ${w.number ?? 'sans numéro'} à affecter${w.hasReserve ? ', avec réserve' : ''}`,
      detail: [driverName(w.driver), w.client?.name ?? w.clientHint, fromNow(w.scannedAt)].filter(Boolean).join(', '),
      action: go(`/lettres-de-voiture?lettre=${w.id}`, 'Rattacher'),
    })),
    ...(documents.data?.filter((d) => d.status === 'EXPIRED').map(documentTask) ?? []),
    ...vehicles.filter((a) => a.daysLeft! < 0).map(vehicleTask),
    // Fins de contrat LLD / LOA : J-90 et J-30, puis échus tant que le contrat n'est pas réglé
    ...ofType('LEASE_END').map((a): Task => {
      const sheet = a.costSheet;
      const vehicle = sheet?.truck ?? sheet?.trailer;
      return {
        key: a.id,
        icon: <KeyRound />,
        tone: a.daysLeft! < 0 ? 'red' : 'gold',
        title: `Contrat ${sheet?.holding} ${vehicle?.code} : ${a.daysLeft! < 0 ? 'échu' : a.daysLeft === 0 ? "se termine aujourd'hui" : `fin J-${a.daysLeft}`}`,
        detail: [sheet?.lessor, a.title.split(' : ')[1]].filter(Boolean).join(', '),
        action: go(leaseLink(sheet?.truck ? 'truck' : 'trailer', vehicle?.id ?? '', role), 'Voir le contrat'),
      };
    }),
    // Contrôles périodiques des matériels (extincteurs...) : J-30, puis échus
    ...ofType('EQUIPMENT_CONTROL').map((a): Task => ({
      key: a.id,
      icon: <Package />,
      tone: a.daysLeft! < 0 ? 'red' : 'gold',
      title: `${a.title.split(' — ')[1]?.split(' : ')[0] ?? 'Matériel'} : ${a.daysLeft! < 0 ? `contrôle échu depuis ${-a.daysLeft!} j` : a.daysLeft === 0 ? "contrôle aujourd'hui" : `contrôle dans ${a.daysLeft} j`}`,
      detail: 'Contrôle périodique à faire passer',
      action: go(`/materiels?materiel=${a.equipmentId}`, parc ? 'Enregistrer le contrôle' : 'Voir'),
    })),
    ...ofType('MILEAGE').map((a): Task => ({
      key: a.id, icon: <Gauge />, tone: 'gold', title: a.title.replace(' — ', ', '), detail: a.description ?? '', action: go(`/camions/${a.truck?.id}`, 'Vérifier'),
    })),
    ...ofType('BREAKDOWN', 'MAINTENANCE_REQUEST').map((a): Task => ({
      key: a.id,
      icon: <Wrench />,
      tone: a.title.startsWith('Véhicule immobilisé') ? 'red' : 'gold',
      title: a.title.replace(' — ', ', ').replace(' : ', ', '),
      detail: a.description ?? '',
      action: go(a.breakdownId ? `/maintenance?panne=${a.breakdownId}` : `/maintenance?onglet=demandes&demande=${a.maintenanceRequestId}`, a.status === 'OPEN' && parc ? 'Traiter' : 'Suivre'),
    })),
    ...(leaves.data?.items ?? []).map((l): Task => ({
      key: l.id,
      icon: <Palmtree />,
      tone: 'gold',
      title: `Congé à valider, ${driverName(l.driver)}`,
      detail: `${LEAVE_TYPE[l.type]}, du ${day(l.startDate)} au ${day(l.endDate)}`,
      action: go(`/conges?demande=${l.id}`, 'Traiter'),
    })),
    ...(overdue.data?.items ?? []).map((a): Task => ({
      key: a.id,
      icon: <CalendarClock />,
      tone: 'gold',
      title: `Rendez-vous à clôturer : ${a.subject}`,
      detail: [driverName(a.driver), APPOINTMENT_KIND[a.kind], dateTime(a.scheduledAt)].join(', '),
      action: go('/rdv-avertissements?onglet=rdv&vue=OVERDUE', 'Clôturer'),
    })),
    ...(toRate.data && toRate.data.items.some((i) => !i.rating) ? [{
      key: 'notation',
      icon: <Star />,
      tone: 'gold' as const,
      title: `Notation de ${monthName(previousMonth)} : ${count(toRate.data.items.filter((i) => !i.rating).length, 'conducteur')} à noter`,
      detail: 'Six critères sur 10 par conducteur, jamais visibles par les conducteurs',
      action: go(`/notation?mois=${previousMonth}`, 'Noter'),
    }] : []),
    ...(missions.data?.items ?? []).map((m): Task => ({
      key: m.id,
      icon: <Navigation />,
      tone: 'gold',
      title: `${m.pickupCity} → ${m.deliveryCity} sans conducteur`,
      detail: `${m.client.name}, ${period(m.pickupAt, m.deliveryAt)}`,
      action: <Button size="small" onClick={() => setAssigning(m)}>Affecter</Button>,
    })),
    ...ofType('INVOICE_LIMITATION').map((a): Task => ({
      key: a.id,
      icon: <Hourglass />,
      tone: a.daysLeft! < 0 ? 'red' : 'gold',
      title: `${a.title.split(' — ')[1]?.split(',')[0]?.replace('facture', 'Facture') ?? 'Facture'} : ${a.daysLeft! < 0 ? 'délai de réclamation dépassé' : `prescription dans ${count(a.daysLeft!, 'jour')}`}`,
      detail: a.description ?? '',
      action: go(`/factures/${a.invoiceId}`, 'Voir la facture'),
    })),
    // Envoi incertain : le niveau ne se refait pas tant que personne n'a répondu
    ...(reminders.data?.items.filter((r) => r.toCheck).map((r): Task => ({
      key: `relance-${r.id}`,
      icon: <MailQuestion />,
      tone: 'gold',
      title: `Relance à vérifier, facture ${r.number}`,
      detail: `${r.client.name} : le message est peut-être parti, dites-le sur la facture`,
      action: go(`/factures/${r.id}`, 'Vérifier'),
    })) ?? []),
    ...(unpaid?.filter((i) => lateDays(i) > 0).map((i): Task => ({
      key: i.id,
      icon: <Euro />,
      tone: 'red',
      title: `Facture ${i.number} en retard (J+${lateDays(i)})`,
      detail: `${i.client.name}, ${euros(i.balanceDue)} à encaisser${reminderOf(i.id)?.disputedAt ? ', en litige' : ''}`,
      action: reminderOf(i.id)?.next?.ready && !reminderOf(i.id)?.disputedAt ? go(`/relances?facture=${i.id}`, 'Relancer') : go(`/factures/${i.id}`, 'Voir la facture'),
    })) ?? []),
    ...(expenses.data?.items ?? []).map((e): Task => ({
      key: e.id,
      icon: <ReceiptEuro />,
      tone: 'gold',
      title: `Note de frais à valider, ${euros(e.amountTtc)}`,
      detail: `${driverName(e.driver)}, ${e.categoryLabel ?? EXPENSE_CATEGORY[e.category]} du ${day(e.spentAt)}`,
      action: go(`/notes-de-frais?note=${e.id}`, 'Vérifier'),
    })),
    ...(approved.data?.total ? [{
      key: 'remboursements',
      icon: <ReceiptEuro />,
      tone: 'gold' as const,
      title: `${count(approved.data.total, 'note')} de frais à rembourser`,
      detail: `${euros(approved.data.totalTtc)} au total`,
      action: go('/notes-de-frais?vue=APPROVED', 'Rembourser'),
    }] : []),
    ...(refused ? [{
      key: 'pennylane',
      icon: <BookUp />,
      tone: 'gold' as const,
      title: `${count(refused, 'document')} non envoyé${refused > 1 ? 's' : ''} dans Pennylane`,
      detail: 'Lisez le message, corrigez, puis renvoyez',
      action: go('/comptabilite?vue=ERROR', 'Voir'),
    }] : []),
    ...(charges.data?.total ? [{
      key: 'charges',
      icon: <HandCoins />,
      tone: 'gold' as const,
      title: `${count(charges.data.total, 'charge')} de la société à vérifier`,
      detail: [charges.data.noReceipt && `${charges.data.noReceipt} sans justificatif`, charges.data.duplicates && count(charges.data.duplicates, 'doublon probable')].filter(Boolean).join(', '),
      action: go('/charges?vue=ANY', 'Vérifier'),
    }] : []),
    ...(documents.data?.filter((d) => d.status === 'EXPIRING' && d.daysLeft! <= SOON).map(documentTask) ?? []),
    ...vehicles.filter((a) => a.daysLeft! >= 0).map(vehicleTask),
  ];
  const sources = [alerts, waybills, documents, missions, leaves, expenses, overdue, toRate, approved, reminders, charges];
  // Une lecture en échec : la liste est peut-être incomplète, on ne dit surtout pas « tout est à jour »
  const failed = sources.some((q) => q.isError && q.data === undefined);
  const loading = !failed && (sources.some((q) => q.isLoading) || (compta && !unpaid));

  return (
    <Section title={loading || failed ? 'À traiter' : `À traiter (${tasks.length})`}>
      {loading ? <Skeleton active avatar paragraph={{ rows: 3 }} /> : (
        <>
          {failed && <Notice type="warning" showIcon style={{ marginBottom: tasks.length ? 12 : 0 }} title="Liste incomplète : certaines données n’ont pas pu être lues" action={<Button size="small" onClick={() => sources.forEach((q) => q.isError && void q.refetch())}>Réessayer</Button>} />}
          {!failed && !tasks.length && <EmptyState text="Rien à traiter. Tout est à jour." />}
          {tasks.slice(0, all ? undefined : SHOWN).map(({ key, icon, tone, title, detail, action }) => (
            <div key={key} className={tone === 'sos' ? 'todo todo-sos' : 'todo'}>
              <IconBadge tone={tone} small>{icon}</IconBadge>
              <div style={{ flex: 1, minWidth: 0 }}>
                <strong>{title}</strong>
                <div className="muted">{detail}</div>
              </div>
              {action}
            </div>
          ))}
          {tasks.length > SHOWN && <Button type="link" style={{ paddingInline: 0, marginTop: 8 }} onClick={() => setAll(!all)}>{all ? 'Réduire' : `Voir les ${tasks.length} points`}</Button>}
        </>
      )}
      {role !== 'COMPTA' && <AssignMissionModal mission={assigning} onClose={() => setAssigning(null)} />}
    </Section>
  );
}
