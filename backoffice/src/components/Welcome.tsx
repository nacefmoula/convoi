import { Button, Modal } from 'antd';
import {
  Building2, CalendarClock, ClipboardCheck, Container, FileText, IdCard, Inbox, MapPin, Navigation, Paperclip, Settings, Siren, Users, Wrench, type LucideIcon,
} from 'lucide-react';
import { useNavigate } from 'react-router';
import { useUser } from '../auth';
import { ROLES } from '../labels';
import { Logo } from '../theme';
import { useOnboarding } from '../onboarding';
import type { Role } from '../types';
import { IconBadge } from './ui';

/** Trois points par rôle. Les fonctions pas encore faites sont annoncées comme telles. */
const POINTS: Partial<Record<Role, [LucideIcon, string][]>> = {
  SUPER_ADMIN: [[Users, 'Les conducteurs et leurs accès'], [Building2, 'Les informations de la société pour les factures'], [Settings, "Une vue d'ensemble de tous les services"]],
  EXPLOITATION: [[MapPin, 'Suivre les conducteurs sur la carte'], [Navigation, 'Créer et affecter les missions'], [Inbox, 'Rattacher les lettres de voiture']],
  RH: [[Users, 'Créer les conducteurs et leurs accès'], [IdCard, 'Suivre les documents et leurs échéances'], [CalendarClock, 'Bientôt : congés, rendez-vous et avertissements']],
  PARC: [[Container, 'Gérer camions et remorques'], [ClipboardCheck, 'Suivre les documents et les états des lieux'], [Wrench, 'Bientôt : pannes et maintenance']],
  COMPTA: [[Building2, 'Clients et contrats'], [FileText, 'Devis et factures'], [Paperclip, 'Factures avec lettres de voiture jointes']],
};

/** Fenêtre de bienvenue, à la première connexion de chaque compte (ONBOARDING.md, B1). */
export default function Welcome() {
  const user = useUser();
  const navigate = useNavigate();
  const { welcomed, save } = useOnboarding(user.id);
  return (
    <Modal open={!welcomed} onCancel={() => save({ welcomed: true })} centered width={480} title={null}
      footer={[
        <Button key="later" size="large" onClick={() => save({ welcomed: true })}>Plus tard</Button>,
        <Button key="start" size="large" type="primary" onClick={() => {
          save({ welcomed: true, folded: false });
          void navigate('/');
        }}>Voir mes premiers pas</Button>,
      ]}
    >
      <div className="welcome">
        <Logo alt="Convoi" />
        <h2>Bienvenue, {user.firstName}</h2>
        <p>Votre rôle : {ROLES[user.role]}. Voici ce que vous pouvez faire ici.</p>
        <ul>
          {(POINTS[user.role] ?? [[Siren, '']]).map(([Icon, text]) => (
            <li key={text}><IconBadge tone="blue"><Icon /></IconBadge>{text}</li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}
