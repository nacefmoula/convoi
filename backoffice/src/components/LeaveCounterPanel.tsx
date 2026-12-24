import { Alert, Button, Descriptions, Flex, Form, Input, InputNumber } from 'antd';
import { CalendarCheck, CalendarPlus, Clock, Palmtree } from 'lucide-react';
import { useState } from 'react';
import { api, useAction, useApi } from '../api';
import { dateTime, day, days, fullName, toDay, todayIso } from '../format';
import { LEAVE_UNIT } from '../labels';
import { useSendIds } from '../sending';
import type { LeaveCounter, LeaveCounterDetail } from '../types';
import FigureTile from './FigureTile';
import { DataTable, DayPicker, FormModal, Loaded, required, Section } from './ui';

const signed = (n: number) => `${n > 0 ? '+' : ''}${n.toLocaleString('fr-FR')}`;

/** Ce que la RH doit faire pour que le compteur soit juste. */
export function counterIssue(counter: LeaveCounter): string | null {
  if (!counter.from) return 'Date d’entrée manquante';
  if (counter.toVerify) return 'Solde initial à saisir';
  if (counter.overdue) return `${days(counter.overdue)} à reporter ou à solder`;
  return null;
}

/** Compteur de congés d'un conducteur (RH) : acquis, pris, en attente, restant, puis le détail du calcul et les ajustements. */
export default function LeaveCounterPanel({ driverId }: { driverId: string }) {
  const query = useApi<LeaveCounterDetail>(`/drivers/${driverId}/leave-counter`);
  const [form, setForm] = useState<'opening' | 'adjust' | null>(null);
  return (
    <Loaded query={query}>
      {(detail) => {
        const { counter } = detail;
        const unit = LEAVE_UNIT[counter.unit];
        return (
          <>
            {counter.from ? (
              <div className="figures">
                <FigureTile icon={<CalendarPlus />} tone="blue" title="Acquis" value={days(counter.acquired)} note={counter.countedUntil ? `Compté jusqu’au ${day(counter.countedUntil)}` : 'Premier mois en cours'} />
                <FigureTile icon={<CalendarCheck />} tone="neutral" title="Pris" value={days(counter.taken)} note="Congés validés, à venir compris" />
                <FigureTile icon={<Clock />} tone={counter.pending ? 'gold' : 'neutral'} title="En attente" value={days(counter.pending)} note="Demandes à traiter" />
                <FigureTile icon={<Palmtree />} tone={counter.remaining < 0 ? 'gold' : 'green'} title="Restant" value={days(counter.remaining)} note="Acquis − pris − en attente" />
              </div>
            ) : <Alert type="warning" showIcon style={{ marginBottom: 16 }} title="Compteur impossible : la date d’entrée manque" description="Renseignez-la avec « Modifier », ou saisissez un solde initial." />}
            {counter.from && counter.toVerify && (
              <Alert type="warning" showIcon style={{ marginBottom: 16 }} title="Solde initial à saisir" action={<Button size="small" onClick={() => setForm('opening')}>Saisir</Button>}
                description="Les congés pris avant le logiciel ne sont pas connus : reprenez le solde du dernier bulletin de paie et sa date." />
            )}
            {counter.overdue > 0 && !counter.toVerify && (
              <Alert type="warning" showIcon style={{ marginBottom: 16 }} title={`${days(counter.overdue)} d’une ancienne période restent à prendre`}
                description="Ils ne sont jamais perdus automatiquement : la RH décide de les reporter ou de les retirer par un ajustement motivé." />
            )}
            <Section title="Détail du calcul" extra={<Flex gap={8} wrap><Button size="small" onClick={() => setForm('opening')}>Solde initial</Button><Button size="small" type="primary" onClick={() => setForm('adjust')}>Ajuster</Button></Flex>}>
              <Descriptions column={1} size="small" items={[
                ...(detail.opening ? [{ label: `Solde initial au ${day(detail.opening.on)}`, children: `${days(counter.opening)}` }] : [{ label: 'Point de départ', children: counter.from ? `Entrée le ${day(counter.from)}` : '-' }]),
                ...counter.periods.map((p) => ({ label: `Période ${p.label}`, children: `${days(p.acquired)}${p.closed ? '' : ', en cours d’acquisition'}` })),
                ...(counter.adjustments ? [{ label: 'Ajustements', children: `${signed(counter.adjustments)} j` }] : []),
                ...(counter.lost ? [{ label: 'Perdus à la fin du report', children: `−${days(counter.lost)}` }] : []),
              ]} />
              <p className="muted" style={{ margin: '12px 0 0' }}><strong>{detail.note}</strong> Nombres en jours {unit}. {detail.rounding}</p>
            </Section>
            {detail.adjustments.length > 0 && (
              <Section title="Ajustements">
                <DataTable<LeaveCounterDetail['adjustments'][number]>
                  items={detail.adjustments}
                  scroll={{}}
                  columns={[
                    { title: 'Date', render: (_, a) => <>{day(a.effectiveOn)}{detail.opening && a.effectiveOn < detail.opening.on && <div className="muted">Déjà compris dans le solde initial</div>}</> },
                    { title: 'Jours', align: 'right', render: (_, a) => <strong>{signed(a.days)}</strong> },
                    { title: 'Motif', render: (_, a) => a.reason },
                    { title: 'Saisi par', render: (_, a) => <>{fullName(a.createdBy)}<div className="muted">{dateTime(a.createdAt)}</div></> },
                  ]}
                />
              </Section>
            )}
            <OpeningForm driverId={driverId} detail={detail} open={form === 'opening'} onClose={() => setForm(null)} />
            <AdjustForm driverId={driverId} unit={unit} open={form === 'adjust'} onClose={() => setForm(null)} />
          </>
        );
      }}
    </Loaded>
  );
}

/** Solde repris du bulletin de paie. La date n'est jamais proposée : elle décide des mois comptés, une date acceptée sans la lire fausserait le compteur. */
export function OpeningForm({ driverId, detail, open, onClose }: { driverId: string; detail: LeaveCounterDetail; open: boolean; onClose: () => void }) {
  const { run, pending } = useAction();
  return (
    <FormModal<{ days?: number | null; on?: string | null }>
      title="Solde initial" open={open} onClose={onClose} pending={pending}
      initialValues={{ days: detail.opening?.days, on: toDay(detail.opening?.on) }}
      onSubmit={(values) => run(() => api.put(`/drivers/${driverId}/leave-opening`, values.days == null ? { days: null, on: null } : values),
        values.days == null ? 'Aucun solde initial : le compteur repart de la date d’entrée' : 'Solde initial enregistré')}
    >
      <Form.Item name="days" label={`Jours ${LEAVE_UNIT[detail.counter.unit]} restants à cette date`} extra="Le solde écrit sur le bulletin de paie. Laissez vide pour repartir de la date d’entrée.">
        <InputNumber min={-60} max={200} step={0.5} precision={2} decimalSeparator="," style={{ width: 160 }} />
      </Form.Item>
      <Form.Item name="on" label="Date de ce solde" dependencies={['days']}
        extra="Le dernier jour du mois écrit sur le bulletin de paie (31/10/2026 pour le bulletin d’octobre 2026). Cette date change le calcul : les droits acquis et les congés pris sont comptés à partir du lendemain."
        rules={[({ getFieldValue }) => ({ required: getFieldValue('days') != null, message: 'Indiquez la date du solde : sans elle, le compteur serait faux' })]}>
        <DayPicker max={todayIso()} min={toDay(detail.hiredAt) ?? undefined} />
      </Form.Item>
    </FormModal>
  );
}

function AdjustForm({ driverId, unit, open, onClose }: { driverId: string; unit: string; open: boolean; onClose: () => void }) {
  const { run, pending } = useAction();
  const ids = useSendIds();
  const save = async (values: object) => {
    const done = await run(() => api.post(`/drivers/${driverId}/leave-adjustments`, { ...values, requestId: ids.of(values) }), 'Ajustement enregistré');
    if (done) ids.reset(); // le même ajustement, plus tard, en est un autre
    return done;
  };
  return (
    <FormModal<{ days: number; on: string; reason: string }>
      title="Ajuster le compteur" open={open} onClose={onClose} pending={pending} initialValues={{ on: todayIso() }}
      onSubmit={save}
    >
      <Form.Item name="days" label={`Jours ${unit}`} extra="Positif pour ajouter des jours, négatif (−2) pour en retirer."
        rules={[...required, { validator: (_, value) => (value === 0 ? Promise.reject(new Error('Différent de zéro')) : Promise.resolve()) }]}>
        <InputNumber min={-99} max={99} step={0.5} precision={2} decimalSeparator="," style={{ width: 160 }} />
      </Form.Item>
      <Form.Item name="on" label="Date" rules={required}><DayPicker max={todayIso()} /></Form.Item>
      <Form.Item name="reason" label="Motif" extra="Il reste dans l’historique. Un ajustement ne se supprime pas : une erreur se corrige par l’ajustement inverse." rules={[...required, { whitespace: true, message: 'Champ obligatoire' }]}>
        <Input.TextArea rows={2} maxLength={300} />
      </Form.Item>
    </FormModal>
  );
}
