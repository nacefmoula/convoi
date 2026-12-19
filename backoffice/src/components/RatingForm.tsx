import { Alert, Button, Flex, Form, Input, InputNumber } from 'antd';
import { api, useAction } from '../api';
import { RATING_CRITERIA, RATING_CRITERION } from '../labels';
import { hasOldCoefficients, monthName, previewGlobal, ratingCoefficients, score as fmt } from '../rating';
import type { Rating, RatingCoefficients, RatingCriterion } from '../types';
import { FormModal } from './ui';

interface Values {
  scores: Partial<Record<RatingCriterion, number>>;
  comments?: Partial<Record<RatingCriterion, string>>;
}

/** Saisie ou correction de la note d'un mois : les six critères sur 10, avec la note globale calculée en direct. */
export default function RatingFormModal({ driverId, driverName, month, rating, coefficients, onClose }: {
  driverId: string;
  driverName: string;
  month: string | null;
  rating?: Rating | null;
  /** Coefficients actuels (Paramètres). Une note déjà saisie garde les siens. */
  coefficients: RatingCoefficients;
  onClose: () => void;
}) {
  const { run, pending } = useAction();
  const used = ratingCoefficients(rating, coefficients) as RatingCoefficients;
  const old = hasOldCoefficients(rating, coefficients);
  const byCriterion = Object.fromEntries((rating?.scores ?? []).map((s) => [s.criterion, s]));
  return (
    <FormModal<Values>
      title={`${rating ? 'Corriger' : 'Noter'} ${driverName}, ${month ? monthName(month) : ''}`}
      okText="Enregistrer la note"
      open={!!month}
      onClose={onClose}
      pending={pending}
      width={640}
      initialValues={{
        scores: Object.fromEntries((rating?.scores ?? []).map((s) => [s.criterion, s.score])),
        comments: Object.fromEntries((rating?.scores ?? []).flatMap((s) => (s.comment ? [[s.criterion, s.comment]] : []))),
      }}
      onSubmit={({ scores, comments }) => run(
        () => api.put(`/ratings/drivers/${driverId}/${month}`, {
          scores: RATING_CRITERIA.map((criterion) => ({ criterion, score: scores[criterion as RatingCriterion], comment: comments?.[criterion as RatingCriterion]?.trim() || null })),
        }),
        'Note enregistrée',
      )}
    >
      <p className="muted" style={{ marginTop: 0 }}>
        Six critères notés sur 10 (au demi-point près ou au dixième). La note globale est la moyenne pondérée par les coefficients, arrondie au dixième.
        Cette note n'est jamais visible par le conducteur.
      </p>
      {old && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="Cette note garde les coefficients de sa saisie"
          description={(
            <>
              Ils diffèrent des coefficients actuels des Paramètres. Corriger les notes ne les change pas.
              <div style={{ marginTop: 8 }}>
                <Button
                  size="small"
                  loading={pending}
                  onClick={() => void run(() => api.post(`/ratings/drivers/${driverId}/${month}/recalculate`), 'Note recalculée avec les coefficients actuels').then((ok) => ok && onClose())}
                >
                  Recalculer avec les coefficients actuels
                </Button>
                <span className="muted"> (la note enregistrée est recalculée, tracé dans le journal ; vos modifications en cours sont perdues)</span>
              </div>
            </>
          )}
        />
      )}
      <div className="rating-grid rating-head" aria-hidden>
        <span>Critère</span><span>Note</span><span>Remarque</span>
      </div>
      {RATING_CRITERIA.map((criterion) => (
        <div key={criterion} className="rating-grid">
          <span>
            <strong>{RATING_CRITERION[criterion]}</strong>
            <span className="muted" style={{ display: 'block' }}>coefficient {used[criterion as RatingCriterion].toLocaleString('fr-FR')}{old && used[criterion as RatingCriterion] !== coefficients[criterion as RatingCriterion] ? ` (actuel : ${coefficients[criterion as RatingCriterion].toLocaleString('fr-FR')})` : ''}</span>
          </span>
          <Form.Item name={['scores', criterion]} rules={[{ required: true, message: 'De 0 à 10' }]} aria-label={`Note ${RATING_CRITERION[criterion]}`}>
            <InputNumber min={0} max={10} step={0.5} precision={1} decimalSeparator="," suffix="/ 10" style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name={['comments', criterion]}>
            <Input maxLength={300} placeholder={byCriterion[criterion]?.comment ? undefined : 'Facultatif'} aria-label={`Remarque ${RATING_CRITERION[criterion]}`} />
          </Form.Item>
        </div>
      ))}
      <Form.Item noStyle shouldUpdate>
        {({ getFieldValue }) => {
          const entries = RATING_CRITERIA.map((c) => ({ score: getFieldValue(['scores', c]) as number | undefined, coefficient: used[c as RatingCriterion] }));
          const global = previewGlobal(entries);
          return (
            <Flex justify="space-between" align="baseline" style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
              <strong>Note globale</strong>
              <span style={{ fontSize: 22, fontWeight: 500 }}>{global === null ? '-' : fmt(global)} <span className="muted">/ 10</span></span>
            </Flex>
          );
        }}
      </Form.Item>
    </FormModal>
  );
}
