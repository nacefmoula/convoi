import { Alert } from 'antd';
import { Link } from 'react-router';

export const DISCLAIMER = 'Estimation de gestion. Les taux sociaux et fiscaux doivent être validés par votre expert-comptable.';

/** Avertissement affiché sur tous les écrans du module. */
export const Disclaimer = () => <Alert type="info" showIcon title={DISCLAIMER} style={{ marginBottom: 16 }} />;

/** Aucune année de paramètres : on n'affiche pas de chiffres faux, on renvoie vers les paramètres. */
export const NoSettings = () => (
  <Alert type="warning" showIcon style={{ marginBottom: 16 }}
    title="Aucun paramètre de prix de revient pour cette année."
    description={<>Renseignez d’abord les taux et les paramètres dans <Link to="/parametres?onglet=prix-de-revient">Paramètres › Prix de revient</Link>.</>} />
);

/** Mention affichée à côté du coût employeur tant que la réduction générale n'est pas saisie. */
export const REDUCTIONS_NOTE = 'Estimation : réduction générale de cotisations à saisir (bulletin ou expert-comptable)';
