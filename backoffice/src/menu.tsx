import { ArrowLeftRight, BellRing, BookUp, Building2, Calculator, CalendarClock, ClipboardCheck, Container, Euro, FileClock, FileText, GraduationCap, HandCoins, History, Inbox, KeyRound, LayoutDashboard, MapPin, MessageSquare, Navigation, Package, Palmtree, ReceiptEuro, Settings, Siren, Star, TrendingUp, Truck, Users, Wrench } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Role } from './types';

export interface MenuEntry {
  label: string;
  icon: ReactNode;
  /** Le SUPER_ADMIN voit tout. */
  roles: Role[];
  /** Absent : rubrique pas encore faite, rangée dans « Bientôt disponible ». */
  path?: string;
  /** Travail en attente, affiché en pastille (voir `useCounts`). */
  count?: CountKey;
}

export type CountKey = 'repairs' | 'expenses' | 'leaves' | 'urgent' | 'missions' | 'documents' | 'waybills' | 'reminders' | 'charges' | 'accounting';

const ALL: Role[] = ['EXPLOITATION', 'RH', 'PARC', 'COMPTA'];

export const MENU: { title: string | null; entries: MenuEntry[] }[] = [
  { title: null, entries: [{ label: 'Tableau de bord', icon: <LayoutDashboard />, roles: ALL, path: '/' }] },
  {
    title: 'Exploitation',
    entries: [
      { label: 'Carte live', icon: <MapPin />, roles: ['EXPLOITATION'], path: '/carte' },
      { label: 'Affectations', icon: <ArrowLeftRight />, roles: ['EXPLOITATION', 'PARC'], path: '/affectations' },
      { label: 'Missions', icon: <Navigation />, roles: ['EXPLOITATION'], path: '/missions', count: 'missions' },
      { label: 'États des lieux', icon: <ClipboardCheck />, roles: ['EXPLOITATION', 'PARC'], path: '/etats-des-lieux' },
      { label: 'Alertes urgentes', icon: <Siren />, roles: ['EXPLOITATION'], path: '/alertes-urgentes', count: 'urgent' },
      { label: 'Messagerie', icon: <MessageSquare />, roles: ['EXPLOITATION'], path: '/messagerie' },
    ],
  },
  {
    title: 'Conducteurs & RH',
    entries: [
      { label: 'Conducteurs', icon: <Users />, roles: ['EXPLOITATION', 'RH'], path: '/conducteurs' },
      { label: 'Alertes documents', icon: <FileClock />, roles: ['EXPLOITATION', 'RH'], path: '/alertes-documents', count: 'documents' },
      { label: 'Planification FCO', icon: <GraduationCap />, roles: ['RH'], path: '/planification-fco' },
      { label: 'Congés', icon: <Palmtree />, roles: ['RH'], path: '/conges', count: 'leaves' },
      { label: 'Notation', icon: <Star />, roles: ['RH'], path: '/notation' },
      { label: 'RDV et avertissements', icon: <CalendarClock />, roles: ['RH'], path: '/rdv-avertissements' },
    ],
  },
  {
    title: 'Parc',
    entries: [
      { label: 'Camions', icon: <Truck />, roles: ['PARC', 'EXPLOITATION'], path: '/camions' },
      { label: 'Remorques', icon: <Container />, roles: ['PARC', 'EXPLOITATION'], path: '/remorques' },
      { label: 'Matériels', icon: <Package />, roles: ['PARC', 'EXPLOITATION'], path: '/materiels' },
      { label: 'Maintenance', icon: <Wrench />, roles: ['PARC', 'EXPLOITATION'], path: '/maintenance', count: 'repairs' },
      { label: 'LLD / LOA', icon: <KeyRound />, roles: ['PARC', 'COMPTA'], path: '/lld-loa' },
    ],
  },
  {
    title: 'Commerce',
    entries: [
      { label: 'Lettres de voiture', icon: <Inbox />, roles: ['EXPLOITATION', 'COMPTA'], path: '/lettres-de-voiture', count: 'waybills' },
      { label: 'Clients et contrats', icon: <Building2 />, roles: ['COMPTA', 'EXPLOITATION'], path: '/clients' },
      { label: 'Devis', icon: <FileText />, roles: ['COMPTA'], path: '/devis' },
      { label: 'Factures', icon: <Euro />, roles: ['COMPTA'], path: '/factures' },
      { label: 'Relances', icon: <BellRing />, roles: ['COMPTA'], path: '/relances', count: 'reminders' },
      { label: 'Notes de frais', icon: <ReceiptEuro />, roles: ['COMPTA'], path: '/notes-de-frais', count: 'expenses' },
      { label: 'Charges', icon: <HandCoins />, roles: ['COMPTA'], path: '/charges', count: 'charges' },
      { label: 'Comptabilité', icon: <BookUp />, roles: ['COMPTA'], path: '/comptabilite', count: 'accounting' },
      { label: 'Prix de revient', icon: <Calculator />, roles: ['COMPTA'], path: '/prix-de-revient' },
      { label: 'Résultat de gestion', icon: <TrendingUp />, roles: ['COMPTA'], path: '/resultat-de-gestion' },
    ],
  },
  {
    title: 'Administration',
    entries: [
      { label: 'Paramètres', icon: <Settings />, roles: ['COMPTA'], path: '/parametres' },
      { label: "Journal d'audit", icon: <History />, roles: [], path: '/journal-audit' },
    ],
  },
];
