import {
  AlertOutlined, AuditOutlined, CalendarOutlined, CarOutlined, ContainerOutlined, CreditCardOutlined, DashboardOutlined,
  EnvironmentOutlined, EuroOutlined, FileDoneOutlined, FileProtectOutlined, FileTextOutlined, InboxOutlined, MessageOutlined,
  ScheduleOutlined, SettingOutlined, ShopOutlined, StarOutlined, SwapOutlined, TeamOutlined, ToolOutlined, WarningOutlined,
} from '@ant-design/icons';
import type { ReactNode } from 'react';
import type { Role } from './types';

export interface MenuEntry {
  label: string;
  icon: ReactNode;
  /** Le SUPER_ADMIN voit tout. */
  roles: Role[];
  /** Absent : rubrique pas encore faite, rangée dans « Bientôt disponible ». */
  path?: string;
}

const ALL: Role[] = ['EXPLOITATION', 'RH', 'PARC', 'COMPTA'];

export const MENU: { title: string | null; entries: MenuEntry[] }[] = [
  { title: null, entries: [{ label: 'Tableau de bord', icon: <DashboardOutlined />, roles: ALL, path: '/' }] },
  {
    title: 'Exploitation',
    entries: [
      { label: 'Carte live', icon: <EnvironmentOutlined />, roles: ['EXPLOITATION'], path: '/carte' },
      { label: 'Affectations', icon: <SwapOutlined />, roles: ['EXPLOITATION', 'PARC'], path: '/affectations' },
      { label: 'Missions', icon: <ScheduleOutlined />, roles: ['EXPLOITATION'], path: '/missions' },
      { label: 'États des lieux', icon: <FileDoneOutlined />, roles: ['EXPLOITATION', 'PARC'], path: '/etats-des-lieux' },
      { label: 'Alertes urgentes', icon: <AlertOutlined />, roles: ['EXPLOITATION'] },
      { label: 'Messagerie', icon: <MessageOutlined />, roles: ['EXPLOITATION'] },
    ],
  },
  {
    title: 'Conducteurs',
    entries: [
      { label: 'Conducteurs', icon: <TeamOutlined />, roles: ['EXPLOITATION', 'RH'], path: '/conducteurs' },
      { label: 'Alertes documents', icon: <WarningOutlined />, roles: ['EXPLOITATION', 'RH'], path: '/alertes-documents' },
      { label: 'Planification FCO', icon: <ScheduleOutlined />, roles: ['RH'] },
      { label: 'Congés', icon: <CalendarOutlined />, roles: ['RH'] },
      { label: 'Notation', icon: <StarOutlined />, roles: ['RH'] },
      { label: 'RDV et avertissements', icon: <FileProtectOutlined />, roles: ['RH'] },
    ],
  },
  {
    title: 'Parc',
    entries: [
      { label: 'Camions', icon: <CarOutlined />, roles: ['PARC', 'EXPLOITATION'], path: '/camions' },
      { label: 'Remorques', icon: <ContainerOutlined />, roles: ['PARC', 'EXPLOITATION'], path: '/remorques' },
      { label: 'Matériels', icon: <InboxOutlined />, roles: ['PARC'] },
      { label: 'Maintenance et pannes', icon: <ToolOutlined />, roles: ['PARC'] },
      { label: 'LLD / LOA', icon: <CreditCardOutlined />, roles: ['PARC'] },
    ],
  },
  {
    title: 'Commerce',
    entries: [
      { label: 'Lettres de voiture', icon: <InboxOutlined />, roles: ['EXPLOITATION', 'COMPTA'], path: '/lettres-de-voiture' },
      { label: 'Clients et contrats', icon: <ShopOutlined />, roles: ['COMPTA', 'EXPLOITATION'], path: '/clients' },
      { label: 'Devis', icon: <FileTextOutlined />, roles: ['COMPTA'], path: '/devis' },
      { label: 'Factures', icon: <EuroOutlined />, roles: ['COMPTA'], path: '/factures' },
      { label: 'Notes de frais', icon: <CreditCardOutlined />, roles: ['COMPTA'] },
    ],
  },
  {
    title: 'Administration',
    entries: [
      { label: 'Paramètres', icon: <SettingOutlined />, roles: [], path: '/parametres' },
      { label: "Journal d'audit", icon: <AuditOutlined />, roles: [] },
    ],
  },
];
