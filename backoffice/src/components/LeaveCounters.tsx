import { Alert, Button, Form, InputNumber, Select } from 'antd';
import dayjs from 'dayjs';
import { Link, useNavigate } from 'react-router';
import { api, useAction, useApi } from '../api';
import { days } from '../format';
import { LEAVE_UNIT } from '../labels';
import type { LeaveCounterRow, LeaveRules } from '../types';
import { PersonCell } from './DriverCells';
import { counterIssue } from './LeaveCounterPanel';
import { DataTable, Loaded, required, RowActions, rowLink, Section, StatusTag } from './ui';

/** Compteurs de tous les conducteurs présents : acquis, pris, en attente, restant. */
export default function LeaveCounters() {
  const query = useApi<{ note: string; items: LeaveCounterRow[] }>('/leaves/counters', { every: 60 });
  const navigate = useNavigate();
  const file = (id: string) => `/conducteurs/${id}?onglet=conges`;
  const unit = query.data?.items[0]?.counter.unit;
  const value = (row: LeaveCounterRow, key: 'acquired' | 'taken' | 'pending' | 'remaining') => (row.counter.from ? days(row.counter[key]) : '-');
  return (
    <>
      <DataTable<LeaveCounterRow>
        query={query}
        items={query.data?.items}
        empty="Aucun conducteur présent."
        onRow={rowLink(({ id }) => void navigate(file(id)))}
        columns={[
          { title: 'Conducteur', render: (_, d) => <PersonCell person={d.user} detail={d.employeeNo} /> },
          { title: 'Acquis', align: 'right', render: (_, d) => value(d, 'acquired') },
          { title: 'Pris', align: 'right', render: (_, d) => value(d, 'taken') },
          { title: 'En attente', align: 'right', render: (_, d) => value(d, 'pending') },
          { title: 'Restant', align: 'right', render: (_, d) => <strong>{value(d, 'remaining')}</strong> },
          { title: 'À vérifier', render: (_, d) => { const issue = counterIssue(d.counter); return issue && <StatusTag tone="gold">{issue}</StatusTag>; } },
          { title: '', align: 'right', render: (_, d) => <RowActions><Link to={file(d.id)}><Button size="small">Ouvrir</Button></Link></RowActions> },
        ]}
      />
      <p className="muted" style={{ marginTop: 12 }}><strong>{query.data?.note}</strong>{unit && ` Nombres en jours ${LEAVE_UNIT[unit]} ; les demandes en attente sont déjà déduites du restant.`}</p>
    </>
  );
}

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

/** Règles du compteur (RH et administrateur) : unité, début de période, report. */
export function LeaveRulesForm() {
  const query = useApi<LeaveRules>('/leaves/rules');
  const { run, pending } = useAction();
  return (
    <Loaded query={query}>
      {(rules) => (
        <Form<LeaveRules> key={JSON.stringify(rules)} layout="vertical" initialValues={rules} style={{ maxWidth: 640 }}
          onFinish={(values) => void run(() => api.put('/leaves/rules', { ...rules, ...values }), 'Règles enregistrées')}>
          <Section title="Règles du compteur de congés">
            <Form.Item name="unit" label="Décompte" rules={required} extra="Ouvrables : 2,5 jours par mois, 30 par an, une semaine compte 6 jours. Ouvrés : 25 par an, une semaine compte 5 jours. Dimanches et jours fériés ne comptent jamais.">
              <Select options={[{ value: 'OUVRABLES', label: 'Jours ouvrables (du lundi au samedi)' }, { value: 'OUVRES', label: 'Jours ouvrés (du lundi au vendredi)' }]} />
            </Form.Item>
            <Form.Item name="periodStartMonth" label="Début de la période" rules={required} extra="Par défaut : du 1er juin au 31 mai.">
              <Select options={MONTHS.map((m) => ({ value: m, label: `1er ${dayjs().month(m - 1).format('MMMM')}` }))} />
            </Form.Item>
            <Form.Item name="carryOver" label="Jours non pris à la fin de l’année de prise" rules={required}>
              <Select options={[{ value: 'KEEP', label: 'Gardés : la RH décide' }, { value: 'EXPIRE', label: 'Perdus après un délai de report' }]} />
            </Form.Item>
            <Form.Item noStyle dependencies={['carryOver']}>
              {({ getFieldValue }) => getFieldValue('carryOver') === 'EXPIRE' && (
                <>
                  <Form.Item name="carryOverMonths" label="Délai de report (mois)" rules={required}><InputNumber min={0} max={36} precision={0} style={{ width: 120 }} /></Form.Item>
                  <Alert type="warning" showIcon style={{ marginBottom: 16 }} title="À valider avec l’expert-comptable" description="Des congés ne se perdent que si l’employeur a informé le salarié et lui a permis de les prendre. Après un arrêt maladie, le report légal est de 15 mois." />
                </>
              )}
            </Form.Item>
            <p className="muted">Les compteurs sont recalculés aussitôt. Ce sont des estimations : le bulletin de paie fait foi.</p>
            <Button type="primary" htmlType="submit" loading={pending}>Enregistrer</Button>
          </Section>
        </Form>
      )}
    </Loaded>
  );
}
