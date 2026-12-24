import { Alert, App, Button } from 'antd';
import { BellRing } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router';
import { api, useAction, useApi } from '../api';
import { useFilters } from '../components/filters';
import { ReminderModal } from '../components/InvoiceReminders';
import { ClientSelect } from '../components/selects';
import { Chips, DataTable, ObjectCell, PageHeader, RowActions, rowLink, StatusTag, useConfirm } from '../components/ui';
import { count, day, euros } from '../format';
import { REMINDER_STATUS } from '../labels';
import type { ReminderList, ReminderSummary, ReminderView } from '../types';

const EMPTY: Record<ReminderView, string> = {
  ALL: 'Aucune facture en retard. Tout est à jour.',
  READY: 'Aucune relance à envoyer ni à vérifier aujourd’hui.',
  WAITING: 'Aucune facture en attente de la prochaine étape.',
  DISPUTE: 'Aucun litige en cours.',
};

/** Relances (COMPTA) : factures échues, prochaine étape de chacune. Le bureau relit et valide chaque envoi. */
export default function RemindersPage() {
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams(); // facture à relancer : ?facture=... (lien du tableau de bord)
  const filters = useFilters<{ view: ReminderView; clientId?: string }>('relances', { view: 'READY' });
  const { view, clientId } = filters.values;
  const query = useApi<ReminderList>('/reminders', { params: { view, clientId }, every: 60 });
  const all = useApi<ReminderList>('/reminders', { params: { view: 'ALL' }, every: 60 });
  const { run, pending } = useAction();
  const { message } = App.useApp();
  const confirm = useConfirm();
  const counts = all.data?.counts;
  const relaunch = (facture: string | null) => setSearch(facture ? { facture } : {}, { replace: true });
  const automatic = () => confirm('Envoyer les relances automatiques maintenant ?', 'Toutes les relances possibles aujourd’hui partent avec leur texte habituel, sauf litiges et mises en demeure.',
    () => run(async () => {
      const { sent, failed, waiting } = await api.post<{ sent: number; failed: number; waiting: number }>('/reminders/run');
      const done = (n: number, word: string) => n > 0 && `${count(n, 'relance')} ${word}${n > 1 ? 's' : ''}`;
      const parts = [done(sent, 'envoyée'), failed > 0 && `${done(failed, 'non envoyée')} (voir la liste)`, waiting > 0 && `${waiting} à faire à la main`].filter(Boolean);
      void message[failed || !sent ? 'warning' : 'success'](parts.join(', ') || 'Aucune relance envoyée', 6);
    }));
  return (
    <>
      <PageHeader title="Relances" subtitle={all.data && (counts!.ALL ? `${count(counts!.ALL, 'facture')} en retard, ${euros(all.data.totalDueCents / 100)} à encaisser. ${all.data.automatic ? 'Envoi automatique activé.' : 'Chaque envoi est validé par vous.'}` : 'Aucune facture en retard.')}>
        {all.data?.automatic && <Button loading={pending} disabled={!all.data.items.some((r) => r.next?.ready && !r.disputedAt)} onClick={automatic}>Envoyer maintenant</Button>}
      </PageHeader>
      {!!all.data?.toCheck && (
        <Alert type="warning" showIcon style={{ marginBottom: 16 }} title={`${count(all.data.toCheck, 'relance')} à vérifier`}
          description="Le serveur d’e-mails n’a pas confirmé l’envoi : le message est peut-être parti. Ouvrez la facture, puis indiquez s’il est bien parti. Rien n’est renvoyé sans votre réponse." />
      )}
      <DataTable<ReminderSummary>
        query={query}
        items={query.data?.items}
        filters={filters}
        emptyIcon={BellRing}
        empty={EMPTY[view]}
        pagination={{ pageSize: 20, hideOnSinglePage: true }}
        onRow={rowLink(({ id }) => void navigate(`/factures/${id}`))}
        toolbar={(
          <>
            <Chips<ReminderView> value={view} onChange={(next) => filters.set({ view: next })} options={[
              { value: 'READY', label: `À relancer ${counts?.READY ?? ''}` },
              { value: 'WAITING', label: `En attente ${counts?.WAITING ?? ''}` },
              { value: 'DISPUTE', label: `Litiges ${counts?.DISPUTE ?? ''}` },
              { value: 'ALL', label: `Toutes ${counts?.ALL ?? ''}` },
            ]} />
            <ClientSelect value={clientId} onChange={(value) => filters.set({ clientId: value })} style={{ width: 220 }} />
          </>
        )}
        columns={[
          { title: 'Facture', render: (_, r) => <ObjectCell icon={BellRing} title={r.number} detail={r.client.name} /> },
          { title: 'Échéance', render: (_, r) => <>{day(r.dueDate)}<div className="muted">{count(r.daysLate, 'jour')} de retard</div></> },
          { title: 'Reste dû', align: 'right', render: (_, r) => <strong>{euros(r.balanceDueCents / 100)}</strong> },
          { title: 'Dernière relance', render: (_, r) => (r.last ? <>{r.last.name} <StatusTag labels={REMINDER_STATUS} value={r.last.status} /><div className="muted">{day(r.last.sentAt ?? r.last.createdAt)}</div></> : '-') },
          {
            title: 'Prochaine étape',
            render: (_, r) => (
              <>
                {r.disputedAt ? <StatusTag tone="gold">En litige</StatusTag> : r.next ? <>{r.next.name}<div className="muted">{r.next.ready ? 'possible maintenant' : `à partir du ${day(r.next.on)}`}</div></> : 'Toutes les étapes sont faites'}
                {r.toCheck && r.last?.status !== 'SENDING' && <div><StatusTag labels={REMINDER_STATUS} value="SENDING" /></div>}
                {r.failed && <div className="muted">Le dernier envoi a échoué : à refaire</div>}
                {!r.client.email && <div className="muted">Adresse e-mail du client manquante</div>}
                {r.limitation?.step && <div><StatusTag tone={r.limitation.step === 12 ? 'red' : 'gold'}>{r.limitation.step === 12 ? 'Prescription dépassée' : `Prescription le ${day(r.limitation.on)}`}</StatusTag></div>}
              </>
            ),
          },
          { title: '', align: 'right', render: (_, r) => (r.toCheck
            ? <RowActions><Button size="small" onClick={() => void navigate(`/factures/${r.id}`)}>Vérifier</Button></RowActions>
            : !r.disputedAt && r.next?.ready && <RowActions><Button size="small" type="primary" onClick={() => relaunch(r.id)}>Relancer</Button></RowActions>) },
        ]}
      />
      <ReminderModal invoiceId={search.get('facture')} onClose={() => relaunch(null)} />
    </>
  );
}
