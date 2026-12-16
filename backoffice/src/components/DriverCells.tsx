import { Avatar, Tooltip } from 'antd';
import type { ReactNode } from 'react';
import { day, fullName } from '../format';
import { DRIVER_DOCUMENTS } from '../labels';
import { TONES } from '../tokens';
import type { DocumentItem, Driver } from '../types';
import { DocumentTag, dueText, ObjectCell, StatusTag } from './ui';

/** Initiales, nom en gras et précision en dessous. */
export const PersonCell = ({ person, detail }: { person: { firstName: string; lastName: string }; detail?: ReactNode }) => (
  <ObjectCell
    avatar={<Avatar style={{ flex: 'none', ...TONES.blue, fontWeight: 600 }}>{person.firstName[0]}{person.lastName[0]}</Avatar>}
    title={fullName(person)}
    detail={detail}
  />
);

/** « Carte conducteur J-12 », « FIMO expirée » : seul le permis s'accorde au masculin. */
export function dueLabel({ type, daysLeft }: DocumentItem) {
  const name = type === 'FIMO_CQC' ? 'FIMO' : type === 'AUTRE' ? 'Autre document' : DRIVER_DOCUMENTS[type];
  if (daysLeft! < 0) return `${name} ${type === 'PERMIS_CE' || type === 'AUTRE' ? 'expiré' : 'expirée'}`;
  return daysLeft === 0 ? `${name} : aujourd'hui` : `${name} ${dueText(daysLeft!)}`;
}

/** Documents expirés ou à renouveler, du plus urgent au moins urgent. */
export const dueDocuments = ({ documents }: Pick<Driver, 'documents'>) =>
  documents.filter((d) => d.status === 'EXPIRED' || d.status === 'EXPIRING').sort((a, b) => a.daysLeft! - b.daysLeft!);

/** Le document le plus urgent ; l'info-bulle liste tous ceux qui sont expirés ou à renouveler. */
export function DriverDocumentsTag({ driver: { documents, documentStatus } }: { driver: Driver }) {
  const due = dueDocuments({ documents });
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
