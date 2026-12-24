import { Button, Flex, Form, Input } from 'antd';
import { Check, Clock, MessageSquare, Send, Smartphone } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api, useAction, useApi } from '../api';
import { PersonCell } from '../components/DriverCells';
import { useFilters } from '../components/filters';
import { DriverSelect } from '../components/selects';
import { Chips, DataTable, Loaded, ObjectCell, PagedTable, PageHeader, required, rowLink, Section, SidePanel, StatusTag } from '../components/ui';
import { count, dateTime, driverName, fullName, time } from '../format';
import { useSendIds } from '../sending';
import type { Message } from '../types';

/** Messagerie (W26) : écrire à un, plusieurs ou tous les conducteurs, et suivre qui a lu. */
export default function MessagesPage() {
  const [search, setSearch] = useSearchParams(); // message ouvert : ?message=... ; destinataire proposé : ?conducteur=...
  const opened = search.get('message');
  // Le destinataire proposé reste dans l'adresse : le message en cours d'écriture n'est pas effacé
  const show = (id: string | null) => setSearch((previous) => {
    if (id) previous.set('message', id);
    else previous.delete('message');
    return previous;
  }, { replace: true });
  const filters = useFilters<{ driverId?: string }>('messagerie', {});
  const { driverId } = filters.values;
  return (
    <>
      <PageHeader title="Messagerie" subtitle="Le message sonne dans l'application. Chaque conducteur confirme qu'il l'a lu et compris." />
      <Composer key={search.get('conducteur')} to={search.get('conducteur')} />
      <PagedTable<Message>
        path="/messages"
        params={{ driverId }}
        every={10}
        filters={filters}
        toolbar={<DriverSelect value={driverId} onChange={(value: string) => filters.set({ driverId: value })} placeholder="Destinataire" style={{ width: 220 }} />}
        emptyIcon={MessageSquare}
        empty="Aucun message envoyé."
        onRow={rowLink(({ id }) => show(id))}
        columns={[
          { title: 'Message', render: (_, m) => <ObjectCell icon={MessageSquare} title={m.subject ?? excerpt(m.body, 60)} detail={m.subject && excerpt(m.body, 80)} /> },
          { title: 'Destinataires', render: (_, m) => (m.receipts.length <= 2 ? m.receipts.map((r) => driverName(r.driver)).join(', ') : `${m.receipts.length} conducteurs`) },
          { title: 'Envoyé le', render: (_, m) => <>{dateTime(m.createdAt)}<div className="muted">{fullName(m.sender)}</div></> },
          { title: 'Lu et compris', render: (_, m) => <ReadTag message={m} /> },
        ]}
      />
      <SidePanel title="Message" size={520} open={!!opened} onClose={() => show(null)} destroyOnHidden>
        {opened && <Detail id={opened} />}
      </SidePanel>
    </>
  );
}

const excerpt = (text: string, max: number) => (text.length > max ? `${text.slice(0, max).trimEnd()}…` : text);

/** « Lu 08:13 » pour un seul destinataire, « 12 / 14 » sinon. */
function ReadTag({ message: { receipts, readCount } }: { message: Message }) {
  const all = readCount === receipts.length;
  const single = receipts.length === 1 ? receipts[0] : undefined;
  const text = single ? (single.readAt ? `Lu à ${time(single.readAt)}` : 'Non lu') : `${readCount} / ${receipts.length}`;
  return <StatusTag tone={all ? 'green' : 'gold'} icon={all ? Check : Clock}>{text}</StatusTag>;
}

type Target = 'SOME' | 'ALL';

function Composer({ to }: { to: string | null }) {
  const [form] = Form.useForm<{ driverIds?: string[]; subject?: string; body: string }>();
  const [target, setTarget] = useState<Target>('SOME');
  const { run, pending } = useAction();
  const ids = useSendIds();
  const submit = async ({ driverIds, subject, body }: { driverIds?: string[]; subject?: string; body: string }) => {
    const recipients = target === 'ALL' ? { all: true } : { driverIds };
    const message = { ...recipients, subject: subject || undefined, body };
    if (await run(() => api.post('/messages', { ...message, requestId: ids.of(message) }), 'Message envoyé')) {
      ids.reset(); // le même texte, plus tard, est un autre message
      form.resetFields();
      setTarget('SOME');
    }
  };
  return (
    <Section title="Nouveau message">
      <Form form={form} layout="vertical" validateTrigger="onBlur" initialValues={{ driverIds: to ? [to] : undefined }} onFinish={(values) => void submit(values)} style={{ maxWidth: 760 }}>
        <Flex vertical gap="small" style={{ marginBottom: 16 }}>
          <Chips<Target> label="Destinataires" value={target} onChange={setTarget} options={[{ value: 'SOME', label: 'Conducteurs choisis' }, { value: 'ALL', label: 'Tous les conducteurs' }]} />
          {target === 'SOME' && (
            <Form.Item name="driverIds" rules={[{ required: true, message: 'Choisissez au moins un conducteur' }]} style={{ margin: 0 }}>
              <DriverSelect mode="multiple" placeholder="Un ou plusieurs conducteurs" aria-label="Destinataires" />
            </Form.Item>
          )}
        </Flex>
        <Form.Item name="subject" label="Objet (facultatif)"><Input maxLength={100} placeholder="Ex. : Verglas sur l'A6" /></Form.Item>
        <Form.Item name="body" label="Message" rules={[...required, { whitespace: true, message: 'Champ obligatoire' }]}>
          <Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={2000} placeholder="Court et direct : il sera lu à l'arrêt." />
        </Form.Item>
        <Flex justify="end"><Button type="primary" htmlType="submit" icon={<Send />} loading={pending}>{target === 'ALL' ? 'Envoyer à tous' : 'Envoyer'}</Button></Flex>
      </Form>
    </Section>
  );
}

function Detail({ id }: { id: string }) {
  const query = useApi<Message>(`/messages/${id}`, { every: 10 });
  return (
    <Loaded query={query}>
      {(message) => (
        <Flex vertical gap="middle">
          {message.subject && <strong style={{ fontSize: 16 }}>{message.subject}</strong>}
          <div style={{ whiteSpace: 'pre-wrap' }}>{message.body}</div>
          <span className="muted">Envoyé le {dateTime(message.createdAt)} par {fullName(message.sender)}. {count(message.readCount, 'accusé')} sur {message.receipts.length}.</span>
          <DataTable
            items={[...message.receipts].sort((a, b) => Number(!!a.readAt) - Number(!!b.readAt)).map((r) => ({ ...r, id: r.driver.id }))}
            columns={[
              { title: 'Conducteur', render: (_, r) => <PersonCell person={r.driver.user} /> },
              {
                title: 'Suivi',
                render: (_, r) => (r.readAt ? <StatusTag tone="green">Lu et compris le {dateTime(r.readAt)}</StatusTag>
                  : r.deliveredAt ? <StatusTag tone="gold" icon={Smartphone}>Reçu, pas encore lu</StatusTag>
                    : <StatusTag icon={Clock}>Pas encore reçu</StatusTag>),
              },
            ]}
          />
        </Flex>
      )}
    </Loaded>
  );
}
