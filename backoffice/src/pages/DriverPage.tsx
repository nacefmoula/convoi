import { Alert, App, Button, Descriptions, Flex } from 'antd';
import { Ban, KeyRound, MessageSquare, UserX } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { api, changed, errorCode, useAction, useApi } from '../api';
import { useCan } from '../auth';
import DriverCostPanel from '../cost/DriverCostPanel';
import ActivationCode from '../components/ActivationCode';
import { AssignmentTable } from '../components/AssignmentTable';
import DocumentsPanel from '../components/DocumentsPanel';
import RatingHistory from '../components/RatingHistory';
import AppointmentsPanel from '../components/AppointmentsPanel';
import DriverNotes from '../components/DriverNotes';
import WarningsPanel from '../components/WarningsPanel';
import DriverFields from '../components/DriverFields';
import { MissionTable } from '../components/MissionTable';
import LeaveCounterPanel from '../components/LeaveCounterPanel';
import LeaveTable, { LeaveDrawer } from '../components/LeaveTable';
import PhotoCard from '../components/PhotoCard';
import { DriverDocumentsTag, dueDocuments, dueLabel } from '../components/DriverCells';
import { DataTable, FormModal, Loaded, PageHeader, PageTabs, RowActions, Section, StatusTag, useConfirm, useNotice } from '../components/ui';
import { dateTime, day, toDay } from '../format';
import { DRIVER_DOCUMENTS, DRIVER_STATUS } from '../labels';
import type { Activation, Device, Driver } from '../types';

/** Fiche conducteur (W5). */
export default function DriverPage() {
  const { id } = useParams();
  const query = useApi<Driver>(`/drivers/${id}`);
  return <Loaded query={query} page>{(driver) => <DriverDetail key={driver.id} driver={driver} />}</Loaded>;
}

const CONFIRMATIONS: Record<string, { field: string; title: string; okText: string }> = {
  DRIVER_WORKING: { field: 'stopWork', title: 'Ce conducteur travaille en ce moment', okText: 'Arrêter et enregistrer' },
  LEAVES_AFTER_EXIT: { field: 'leavesChecked', title: 'Des congés après la date de sortie', okText: 'Garder cette date' },
};

function DriverDetail({ driver }: { driver: Driver }) {
  const exploitation = useCan('EXPLOITATION');
  const rh = useCan('RH');
  const admin = useCan();
  const canSeeCosts = useCan('COMPTA'); // salaires : administrateur et comptabilité seulement
  const [search, setSearch] = useSearchParams(); // l'onglet ouvert est dans l'adresse
  const [editing, setEditing] = useState(false);
  const { message } = App.useApp();
  const notice = useNotice();
  const { run, pending } = useAction();
  const confirm = useConfirm();

  const due = dueDocuments(driver);
  const initial = { ...driver, birthDate: toDay(driver.birthDate), hiredAt: toDay(driver.hiredAt), leftOn: toDay(driver.leftOn) };
  const opened = useRef<object>({}); // valeurs affichées à l'ouverture du formulaire

  const newCode = () => confirm(
    "Créer un nouveau code d'activation ?",
    "Il permet au conducteur de choisir un nouveau mot de passe. L'ancien code ne sera plus valable.",
    () => run(async () => {
      const activation = await api.post<Activation>(`/drivers/${driver.id}/activation-code`);
      notice('info', { title: "Code d'activation", content: <ActivationCode {...activation} /> });
    }),
  );

  /** L'API demande une confirmation quand l'enregistrement a des suites (`CONFIRMATIONS`) : une à la fois, puis on renvoie. */
  const save = async (values: Partial<Driver>) => {
    const confirmed: Record<string, boolean> = {};
    let saved = false;
    const done = await run(async () => {
      while (!saved) {
        try {
          await api.patch(`/drivers/${driver.id}`, { ...changed(opened.current, values), ...confirmed });
          saved = true;
        } catch (error) {
          const ask = error instanceof Error ? CONFIRMATIONS[errorCode(error) ?? ''] : undefined;
          if (!ask || confirmed[ask.field]) throw error;
          if (!(await notice('confirm', { title: ask.title, content: `${(error as Error).message}. Continuer ?`, okText: ask.okText, okButtonProps: { danger: true }, cancelText: 'Revenir au formulaire' }))) return;
          confirmed[ask.field] = true;
        }
      }
    });
    if (done && saved) void message.success('Conducteur modifié');
    return done && saved;
  };

  /** Effacement sans retour : confirmé une première fois, puis une seconde si la durée de conservation n'est pas écoulée. */
  const anonymize = async () => {
    const ask = (title: string, content: ReactNode, okText: string) => notice('confirm', { width: 520, title, content, okText, okButtonProps: { danger: true }, cancelText: 'Annuler', focusable: { autoFocusButton: 'cancel' } });
    const send = (early?: boolean) => api.post(`/drivers/${driver.id}/anonymize`, { early });
    if (!(await ask(`Anonymiser ${driver.firstName} ${driver.lastName} ?`, <>
      <p>Seront effacés : nom, coordonnées, photo, documents, notes RH, avertissements, rendez-vous, notations, messages, positions GPS et signatures.</p>
      <p style={{ marginBottom: 0 }}>Restent, sans son nom : missions, lettres de voiture, factures, notes de frais et dates de congés. <strong>Cette action ne s’annule pas.</strong></p>
    </>, 'Anonymiser'))) return;
    let done = true;
    await run(async () => {
      try {
        await send();
      } catch (error) {
        if (!(error instanceof Error) || errorCode(error) !== 'KEEP_LONGER') throw error;
        done = await ask('Est-ce trop tôt ?', `${error.message}. Effacer quand même, sans retour possible ?`, 'Effacer quand même');
        if (done) await send(true);
      }
    }).then((ok) => { if (ok && done) void message.success('Conducteur anonymisé'); });
  };

  return (
    <>
      <PageHeader
        title={`${driver.firstName} ${driver.lastName}`}
        subtitle={[driver.employeeNo && `Matricule ${driver.employeeNo}`, driver.phone, driver.email].filter(Boolean).join(' · ')}
        tags={<><StatusTag labels={DRIVER_STATUS} value={driver.status} /><DriverDocumentsTag driver={driver} /></>}
        menu={driver.anonymizedAt ? undefined : [
          // Un conducteur sorti ne peut plus se connecter : pas de code
          ...(driver.status === 'LEFT' ? [] : [{ key: 'code', label: "Nouveau code d'activation", icon: <KeyRound />, onClick: newCode }]),
          ...(admin && driver.status === 'LEFT' ? [{ key: 'anonymize', label: 'Anonymiser…', icon: <UserX />, danger: true, onClick: () => void anonymize() }] : []),
        ]}
      >
        {exploitation && driver.status === 'ACTIVE' && <Link to={`/messagerie?conducteur=${driver.id}`}><Button icon={<MessageSquare />}>Envoyer un message</Button></Link>}
        {!driver.anonymizedAt && <Button type="primary" onClick={() => { opened.current = initial; setEditing(true); }}>Modifier</Button>}
      </PageHeader>
      {driver.anonymizedAt && <Alert type="info" showIcon style={{ marginBottom: 16 }} title={`Conducteur anonymisé le ${day(driver.anonymizedAt)} : son identité, ses documents et ses données RH ont été effacés.`} />}
      {due.length > 0 && (
        <Alert showIcon style={{ marginBottom: 16 }} type={due[0].status === 'EXPIRED' ? 'error' : 'warning'}
          title={due.map(dueLabel).join(', ')}
          action={<Button size="small" onClick={() => setSearch({ onglet: 'documents' })}>{rh ? 'Renouveler' : 'Voir les documents'}</Button>} />
      )}
      <PageTabs
        activeKey={search.get('onglet') ?? 'infos'}
        onChange={(onglet) => setSearch({ onglet }, { replace: true })}
        items={[
          {
            key: 'infos',
            label: 'Infos',
            children: (
              <Flex gap="middle" wrap align="start">
                <PhotoCard photoId={driver.photoId} path={`/drivers/${driver.id}/photo`} canEdit alt={`Photo de ${driver.firstName} ${driver.lastName}`} />
                <Descriptions bordered size="small" column={1} style={{ flex: 1, minWidth: 'min(360px, 100%)' }}
                  items={[
                    { label: 'Matricule', children: driver.employeeNo || '-' },
                    { label: 'E-mail (identifiant)', children: driver.email },
                    { label: 'Téléphone', children: driver.phone || '-' },
                    { label: 'Adresse', children: driver.address || '-' },
                    { label: 'Date de naissance', children: day(driver.birthDate) },
                    { label: "Date d'entrée", children: day(driver.hiredAt) },
                    { label: 'Type de contrat', children: driver.contractType || '-' },
                    ...(driver.leftOn ? [{ label: 'Date de sortie', children: day(driver.leftOn) }] : []),
                  ]}
                />
              </Flex>
            ),
          },
          {
            key: 'documents',
            label: 'Documents',
            children: <DocumentsPanel path={`/drivers/${driver.id}/documents`} itemPath="/driver-documents" labels={DRIVER_DOCUMENTS} canEdit={rh} withIssueDate />,
          },
          ...(exploitation
            ? [
                { key: 'affectations', label: 'Affectations', children: <AssignmentTable params={{ driverId: driver.id }} /> },
                { key: 'missions', label: 'Missions', children: <MissionTable params={{ driverId: driver.id }} /> },
              ]
            : []),
          { key: 'appareils', label: 'Appareils', children: <Devices driverId={driver.id} /> },
          ...(canSeeCosts ? [{ key: 'cout', label: 'Coût employeur', children: <DriverCostPanel id={driver.id} /> }] : []),
          ...(rh ? [{ key: 'notes', label: 'Notes', children: <DriverNotes driverId={driver.id} /> }] : []),
          ...(rh ? [{ key: 'avertissements', label: 'Avertissements', children: <WarningsPanel driverId={driver.id} /> }, { key: 'rdv', label: 'RDV', children: <AppointmentsPanel driverId={driver.id} /> }] : []),
          ...(rh ? [{ key: 'notation', label: 'Notation', children: <RatingHistory driverId={driver.id} /> }] : []),
          ...(rh ? [{ key: 'conges', label: 'Congés', children: <><LeaveCounterPanel driverId={driver.id} /><Section title="Congés et absences"><LeaveTable params={{ driverId: driver.id }} /></Section><LeaveDrawer /></> }] : []),
        ]}
      />
      <FormModal
        title="Modifier le conducteur"
        open={editing}
        onClose={() => setEditing(false)}
        pending={pending}
        width={640}
        initialValues={initial}
        onSubmit={save}
      >
        <DriverFields withStatus />
      </FormModal>
    </>
  );
}

function Devices({ driverId }: { driverId: string }) {
  const query = useApi<Device[]>(`/drivers/${driverId}/devices`);
  const { run } = useAction();
  const confirm = useConfirm();
  return (
    <Section>
      <DataTable<Device>
        query={query}
        items={query.data}
        empty="Aucun appareil : le conducteur ne s'est pas encore connecté."
        columns={[
          { title: 'Appareil', dataIndex: 'name' },
          { title: 'Système', dataIndex: 'platform', render: (v: string) => (v === 'IOS' ? 'iOS' : 'Android') },
          { title: 'Première connexion', dataIndex: 'createdAt', render: dateTime },
          { title: 'Dernière activité', dataIndex: 'lastSeenAt', render: dateTime },
          { title: 'État', render: (_, d) => (d.revokedAt ? <StatusTag>Révoqué le {dateTime(d.revokedAt)}</StatusTag> : <StatusTag tone="green">Autorisé</StatusTag>) },
          {
            title: '', align: 'right',
            render: (_, d) => !d.revokedAt && (
              <RowActions menu={[{
                key: 'revoke', label: 'Révoquer', icon: <Ban />, danger: true,
                onClick: () => confirm(
                  `Révoquer « ${d.name} » ?`,
                  "Cet appareil sera déconnecté et ne pourra plus se reconnecter. Les données du conducteur sont conservées.",
                  () => run(() => api.post(`/devices/${d.id}/revoke`), 'Appareil révoqué'), true,
                ),
              }]} />
            ),
          },
        ]}
      />
    </Section>
  );
}
