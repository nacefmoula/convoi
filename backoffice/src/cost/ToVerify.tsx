import { Popconfirm } from 'antd';
import { ShieldQuestion } from 'lucide-react';
import { api, useAction } from '../api';
import { StatusTag } from '../components/ui';

/**
 * Badge « à vérifier » : une valeur reprise d'un relevé, pas encore confirmée par un professionnel du chiffre.
 * Un clic (avec confirmation) la marque comme vérifiée.
 */
export function ToVerifyBadge({ onValidate, what = 'cette valeur' }: { onValidate: () => Promise<unknown>; what?: string }) {
  return (
    <Popconfirm
      title="Marquer comme vérifié ?"
      description={`Confirmez que ${what} a été validé avec un professionnel du chiffre.`}
      okText="C’est vérifié"
      cancelText="Annuler"
      onConfirm={() => void onValidate()}
    >
      <button type="button" className="badge-button" aria-label={`À vérifier : ${what}. Cliquer pour valider.`}>
        <StatusTag tone="gold" icon={ShieldQuestion}>À vérifier</StatusTag>
      </button>
    </Popconfirm>
  );
}

/** Valide d'un clic tous les taux « à vérifier » d'une année (paramètres, cotisations, barème). */
export function VerifyYearBadge({ year }: { year: number }) {
  const { run } = useAction();
  return (
    <ToVerifyBadge
      what={`l’ensemble des taux ${year} (paramètres, cotisations, barème)`}
      onValidate={() => run(() => api.post(`/cost/settings/${year}/verify`), `Taux ${year} marqués comme vérifiés`)}
    />
  );
}
