import { Typography } from 'antd';
import { dateTime } from '../format';
import type { Activation } from '../types';

/** L'API ne renvoie ce code qu'une fois : il n'est pas conservé en clair. */
export default function ActivationCode({ activationCode, activationExpiresAt, office }: Activation & { office?: boolean }) {
  return (
    <>
      <p>
        {office
          ? 'Code d’activation à remettre à la personne. Sur la page de connexion, elle clique sur « Première connexion » et choisit son mot de passe.'
          : 'Code d’activation à remettre au conducteur. Il le saisit dans l’application mobile et choisit son mot de passe.'}
      </p>
      <Typography.Title level={2} copyable style={{ margin: '8px 0', letterSpacing: 2 }}>{activationCode}</Typography.Title>
      <p>Valable jusqu'au {dateTime(activationExpiresAt)}. Notez-le : il ne sera plus affiché.</p>
    </>
  );
}
