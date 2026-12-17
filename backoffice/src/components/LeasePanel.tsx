import { Alert, Button, Descriptions, Flex, Form, Input, Select } from 'antd';
import dayjs from 'dayjs';
import { KeyRound } from 'lucide-react';
import { api, emptyToNull, useAction, useApi } from '../api';
import { EuroInput, IntInput, McInput } from '../cost/fields';
import { eur, km, perKm } from '../cost/format';
import { day, toDay } from '../format';
import { LEASE_DOCUMENTS, LEASE_STATUS } from '../labels';
import type { Lease } from '../types';
import DocumentsPanel from './DocumentsPanel';
import LeaseProgress from './LeaseProgress';
import { DayPicker, EmptyState, FormModal, Loaded, Section, StatusTag, useConfirm, required } from './ui';
import { useState } from 'react';

interface Detail {
  vehicle: { id: string; code: string; plate: string };
  lease: Lease | null;
}

interface FormValues {
  holding: 'LLD' | 'LOA';
  lessor?: string;
  contractNumber?: string;
  rentStartDate: string;
  rentMonths: number;
  monthlyRentCents: number;
  contractKm?: number | null;
  contractStartKm?: number | null;
  extraKmMc?: number | null;
  contactName?: string;
  contactPhone?: string;
  contactEmail?: string;
}

/** Fin d'un contrat : début + durée - 1 jour (même règle que l'API, qui fait foi). */
const endOf = (start?: string | null, months?: number | null) => (start && months ? dayjs(start).add(months, 'month').subtract(1, 'day') : null);

/**
 * Onglet « LLD / LOA » d'un camion ou d'une remorque : contrat, avancement (durée et kilomètres), contact et documents.
 * Le loyer saisi ici est celui de la fiche coûts : il alimente le prix de revient, sans seconde saisie.
 */
export default function LeasePanel({ kind, id, canEdit }: { kind: 'trucks' | 'trailers'; id: string; canEdit: boolean }) {
  const truck = kind === 'trucks';
  const path = `/leases/vehicle/${truck ? 'truck' : 'trailer'}/${id}`;
  const query = useApi<Detail>(path);
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);

  return (
    <Loaded query={query}>
      {({ lease }) => (
        <>
          {!lease
            ? (
              <Section>
                <EmptyState icon={KeyRound} text={`Ce ${truck ? 'camion' : 'véhicule'} n'est pas en location (achat).`}>
                  {canEdit && <Button type="primary" onClick={() => setEditing(true)}>Déclarer un contrat LLD / LOA</Button>}
                </EmptyState>
              </Section>
            )
            : <Contract lease={lease} canEdit={canEdit} onEdit={() => setEditing(true)} onRemove={() => confirm(
              'Supprimer ce contrat ?',
              "Le véhicule repasse en « achat » sur la fiche coûts, à revoir par la comptabilité. L'ancien contrat reste lisible dans le journal d'audit.",
              () => run(() => api.delete(path), 'Contrat supprimé'), true,
            )} />}
          <DocumentsPanel path={`/${kind}/${id}/documents`} itemPath="/vehicle-documents" labels={LEASE_DOCUMENTS} canEdit={canEdit} required={['CONTRAT_LOCATION']} title="Documents du contrat" />
          <FormModal<FormValues>
            title={lease ? 'Modifier le contrat' : 'Déclarer un contrat LLD / LOA'}
            open={editing}
            onClose={() => setEditing(false)}
            pending={pending}
            width={640}
            initialValues={lease
              ? { holding: lease.holding, lessor: lease.lessor, contractNumber: lease.contractNumber, rentStartDate: toDay(lease.startDate), rentMonths: lease.durationMonths, monthlyRentCents: lease.monthlyRentCents, contractKm: lease.contractKm, contractStartKm: lease.startKm, extraKmMc: lease.extraKmMc, contactName: lease.contact.name, contactPhone: lease.contact.phone, contactEmail: lease.contact.email }
              : { holding: 'LLD' }}
            onSubmit={(values) => run(() => api.put(path, emptyToNull({
              ...values,
              // Sur une remorque, pas de compteur : ces champs ne sont pas proposés
              contractKm: truck ? values.contractKm ?? null : null,
              contractStartKm: truck ? values.contractStartKm ?? null : null,
            })), 'Contrat enregistré')}
          >
            <Flex gap="middle">
              <Form.Item name="holding" label="Type" rules={required} style={{ width: 160 }}>
                <Select options={[{ value: 'LLD', label: 'LLD' }, { value: 'LOA', label: 'LOA' }]} />
              </Form.Item>
              <Form.Item name="lessor" label="Organisme" style={{ flex: 1 }}><Input maxLength={120} /></Form.Item>
              <Form.Item name="contractNumber" label="N° de contrat" style={{ flex: 1 }}><Input maxLength={60} /></Form.Item>
            </Flex>
            <Flex gap="middle">
              <Form.Item name="rentStartDate" label="Début" rules={required} style={{ flex: 1 }}><DayPicker /></Form.Item>
              <Form.Item name="rentMonths" label="Durée" rules={required} style={{ flex: 1 }}><IntInput suffix="mois" min={1} max={240} /></Form.Item>
              <Form.Item name="monthlyRentCents" label="Loyer mensuel HT" rules={required} style={{ flex: 1 }}
                extra="Le même que sur la fiche coûts."><EuroInput /></Form.Item>
            </Flex>
            <Form.Item noStyle shouldUpdate={(a, b) => a.rentStartDate !== b.rentStartDate || a.rentMonths !== b.rentMonths}>
              {({ getFieldValue }) => {
                const end = endOf(getFieldValue('rentStartDate'), getFieldValue('rentMonths'));
                return end && <Alert type="info" showIcon style={{ marginBottom: 16 }} title={`Fin du contrat : ${end.format('DD/MM/YYYY')}`} />;
              }}
            </Form.Item>
            {truck && (
              <Flex gap="middle">
                <Form.Item name="contractKm" label="Km contractuels (durée totale)" style={{ flex: 1 }}><IntInput suffix="km" min={1} /></Form.Item>
                <Form.Item name="contractStartKm" label="Compteur au début" style={{ flex: 1 }}><IntInput suffix="km" /></Form.Item>
                <Form.Item name="extraKmMc" label="Coût du km supplémentaire" style={{ flex: 1 }}><McInput suffix="€/km" /></Form.Item>
              </Flex>
            )}
            {!truck && <Form.Item name="extraKmMc" label="Coût du km supplémentaire" style={{ maxWidth: 240 }}><McInput suffix="€/km" /></Form.Item>}
            <Flex gap="middle">
              <Form.Item name="contactName" label="Contact" style={{ flex: 1 }}><Input maxLength={120} /></Form.Item>
              <Form.Item name="contactPhone" label="Téléphone" style={{ flex: 1 }}><Input maxLength={30} /></Form.Item>
              <Form.Item name="contactEmail" label="E-mail" style={{ flex: 1 }} rules={[{ type: 'email', message: 'Adresse e-mail invalide' }]}><Input maxLength={120} /></Form.Item>
            </Flex>
          </FormModal>
        </>
      )}
    </Loaded>
  );
}

function Contract({ lease, canEdit, onEdit, onRemove }: { lease: Lease; canEdit: boolean; onEdit: () => void; onRemove: () => void }) {
  const pace = lease.monthsElapsed !== null && lease.durationMonths ? lease.monthsElapsed / lease.durationMonths : undefined;
  const due = lease.daysLeft === null ? null : lease.daysLeft < 0 ? `terminé depuis ${-lease.daysLeft} jour${lease.daysLeft < -1 ? 's' : ''}` : lease.daysLeft === 0 ? "dernier jour aujourd'hui" : `dans ${lease.daysLeft} jour${lease.daysLeft > 1 ? 's' : ''}`;
  const over = lease.projectedKm !== null && lease.contractKm !== null && lease.projectedKm > lease.contractKm;
  return (
    <Section
      title={<Flex gap="small" align="center">Contrat {lease.holding}{lease.lessor && ` - ${lease.lessor}`}<StatusTag labels={LEASE_STATUS} value={lease.status} /></Flex>}
      extra={canEdit && (
        <Flex gap="small">
          <Button danger onClick={onRemove}>Supprimer le contrat</Button>
          <Button type="primary" onClick={onEdit}>Modifier</Button>
        </Flex>
      )}
    >
      {lease.status === 'ENDED' && <Alert type="error" showIcon style={{ marginBottom: 16 }} title="Contrat échu" description="La date de fin est dépassée : prolongez le contrat, rachetez ou restituez le véhicule." />}
      {lease.status === 'INCOMPLETE' && <Alert type="warning" showIcon style={{ marginBottom: 16 }} title="Dates à compléter" description="Renseignez le début et la durée pour suivre l'échéance." />}
      <Flex vertical gap="middle" style={{ marginBottom: 24, maxWidth: 720 }}>
        {lease.monthsElapsed !== null && lease.durationMonths && (
          <LeaseProgress label="Durée écoulée" value={lease.monthsElapsed} max={lease.durationMonths} unit="mois" />
        )}
        {lease.drivenKm !== null && lease.contractKm ? (
          <LeaseProgress label="Kilomètres parcourus" value={lease.drivenKm} max={lease.contractKm} unit="km" pace={pace} />
        ) : lease.kind === 'truck' && (
          <span className="muted">Kilomètres : renseignez le kilométrage contractuel et le compteur au début du contrat pour suivre la consommation.</span>
        )}
        {lease.projectedKm !== null && lease.contractKm !== null && (
          <span className={over ? undefined : 'muted'}>
            Au rythme actuel : {km(lease.projectedKm)} à l'échéance
            {over ? `, soit ${km(lease.projectedKm - lease.contractKm)} de plus que le contrat${lease.projectedOverrunCents ? ` (environ ${eur(lease.projectedOverrunCents)} de km supplémentaires)` : ''}` : ', dans le contrat'}.
          </span>
        )}
      </Flex>
      <Descriptions bordered size="small" column={{ xs: 1, md: 2 }} items={[
        { label: 'Organisme', children: lease.lessor || '-' },
        { label: 'N° de contrat', children: lease.contractNumber || '-' },
        { label: 'Loyer mensuel HT', children: <>{eur(lease.monthlyRentCents)} <span className="muted">(alimente le prix de revient)</span></> },
        { label: 'Durée', children: lease.durationMonths ? `${lease.durationMonths} mois` : '-' },
        { label: 'Début', children: day(lease.startDate) },
        { label: 'Fin', children: lease.endDate ? <>{day(lease.endDate)} <span className="muted">({due})</span></> : '-' },
        ...(lease.kind === 'truck'
          ? [
              { label: 'Km contractuels', children: lease.contractKm ? km(lease.contractKm) : '-' },
              { label: 'Compteur au début', children: lease.startKm !== null ? km(lease.startKm) : '-' },
              { label: 'Compteur actuel', children: lease.currentKm !== null ? km(lease.currentKm) : '-' },
            ]
          : []),
        { label: 'Coût du km supplémentaire', children: lease.extraKmMc !== null ? perKm(lease.extraKmMc) : '-' },
        { label: 'Contact', children: lease.contact.name || '-' },
        { label: 'Téléphone', children: lease.contact.phone ? <a href={`tel:${lease.contact.phone.replaceAll(' ', '')}`}>{lease.contact.phone}</a> : '-' },
        { label: 'E-mail', children: lease.contact.email ? <a href={`mailto:${lease.contact.email}`}>{lease.contact.email}</a> : '-' },
      ]} />
    </Section>
  );
}
