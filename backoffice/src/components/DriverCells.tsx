import { Avatar, Flex, Tooltip } from 'antd';
import { day, fullName } from '../format';
import { DRIVER_DOCUMENTS } from '../labels';
import { TONES } from '../tokens';
import type { DocumentItem, Driver } from '../types';
import { DocumentTag, dueText, StatusTag } from './ui';

/** Initiales, nom en gras et e-mail en dessous. */
export const PersonCell = ({ person }: { person: { firstName: string; lastName: string; email: string } }) => (
  <Flex align="center" gap={12}>
    <Avatar style={{ flex: 'none', ...TONES.blue, fontWeight: 600 }}>{person.firstName[0]}{person.lastName[0]}</Avatar>
    <div>
      <strong>{fullName(person)}</strong>
      <div className="muted">{person.email}</div>
    </div>
  </Flex>
);

/** « Carte conducteur J-12 », « FIMO expirée » : seul le permis s'accorde au masculin. */
export function dueLabel({ type, daysLeft }: DocumentItem) {
  const name = type === 'FIMO_CQC' ? 'FIMO' : type === 'AUTRE' ? 'Autre document' : DRIVER_DOCUMENTS[type];
  if (daysLeft! < 0) return `${name} ${type === 'PERMIS_CE' || type === 'AUTRE' ? 'expiré' : 'expirée'}`;
  return daysLeft === 0 ? `${name} : aujourd'hui` : `${name} ${dueText(daysLeft!)}`;
}

/** Le document le plus urgent ; l'info-bulle liste tous ceux qui sont expirés ou à renouveler. */
export function DriverDocumentsTag({ driver: { documents, documentStatus } }: { driver: Driver }) {
  const due = documents
    .filter((d) => d.status === 'EXPIRED' || d.status === 'EXPIRING')
    .sort((a, b) => a.daysLeft! - b.daysLeft!);
  if (!due.length) return <DocumentTag status={documentStatus} />;
  return (
    <Tooltip title={due.map((d) => <div key={d.id}>{dueLabel(d)} ({day(d.expiresAt)})</div>)}>
      {/* Tooltip a besoin d'un élément qui reçoit la souris */}
      <span>
        <StatusTag tone={due[0].status === 'EXPIRED' ? 'red' : 'gold'}>{dueLabel(due[0])}</StatusTag>
        {due.length > 1 && <span className="muted">+{due.length - 1}</span>}
      </span>
    </Tooltip>
  );
}
