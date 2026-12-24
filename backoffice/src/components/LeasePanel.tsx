import { Alert, Button, Checkbox, Descriptions, Flex, Form, Input, Radio, Select } from 'antd';
import dayjs from 'dayjs';
import { KeyRound } from 'lucide-react';
import { useState } from 'react';
import { api, changed, emptyToNull, useAction, useApi } from '../api';
import { EuroInput, IntInput, McInput } from '../cost/fields';
import { atMost } from '../limits';
import { eur, km, perKm } from '../cost/format';
import { day, toDay } from '../format';
import { LEASE_DOCUMENTS, LEASE_OUTCOME, LEASE_STATUS } from '../labels';
import type { Lease } from '../types';
import DocumentsPanel from './DocumentsPanel';
import LeaseProgress from './LeaseProgress';
import { DayPicker, EmptyState, FormModal, Loaded, Section, StatusTag, useConfirm, required, twoColumns } from './ui';

interface Detail {
  vehicle: { id: string; code: string; plate: string };
  lease: Lease | null;
}

type KmMode = 'total' | 'year';

interface FormValues {
  holding: 'LLD' | 'LOA';
  lessor?: string;
  contractNumber?: string;
  rentStartDate: string;
  rentMonths: number;
  monthlyRentCents: number;
  kmMode?: KmMode;
  contractKm?: number | null;
  contractStartKm?: number | null;
  extraKmMc?: number | null;
  contactName?: string;
  contactPhone?: string;
  contactEmail?: string;
}

interface EndValues {
  outcome: 'RETURNED' | 'PURCHASED' | 'EXTENDED';
  date?: string;
  note?: string;
  purchasePriceCents?: number;
  amortizationYears?: number;
  residualValueCents?: number | null;
  endDate?: string;
  monthlyRentCents?: number;
  retireVehicle?: boolean;
}

const formOf = (lease: Lease) => ({
  holding: lease.holding, lessor: lease.lessor, contractNumber: lease.contractNumber, rentStartDate: toDay(lease.startDate), rentMonths: lease.durationMonths,
  monthlyRentCents: lease.monthlyRentCents, kmMode: 'total', contractKm: lease.contractKm, contractStartKm: lease.startKm, extraKmMc: lease.extraKmMc,
  contactName: lease.contact.name, contactPhone: lease.contact.phone, contactEmail: lease.contact.email,
}) as FormValues;

/** Fin d'un contrat : début + durée - 1 jour (même règle que l'API, qui fait foi). */
const endOf = (start?: string | null, months?: number | null) => (start && months ? dayjs(start).add(months, 'month').subtract(1, 'day') : null);

/**
 * Onglet « LLD / LOA » d'un camion ou d'une remorque : contrat, avancement (durée et kilomètres), contact et documents.
 * Le loyer saisi ici est celui de la fiche coûts : il alimente le prix de revient, sans seconde saisie.
 * `canEdit` faux = lecture seule (comptabilité).
 */
export default function LeasePanel({ kind, id, canEdit }: { kind: 'trucks' | 'trailers'; id: string; canEdit: boolean }) {
  const truck = kind === 'trucks';
  const path = `/leases/vehicle/${truck ? 'truck' : 'trailer'}/${id}`;
  const query = useApi<Detail>(path);
  const { run, pending } = useAction();
  const confirm = useConfirm();
  // 'edit' : modifier le contrat en cours ; 'new' : déclarer un contrat (aucun, ou après un contrat terminé) ; 'end' : le terminer
  const [dialog, setDialog] = useState<'edit' | 'new' | 'end' | null>(null);
  const close = () => setDialog(null);
  const toBody = ({ kmMode, contractKm, ...values }: FormValues) => emptyToNull({
    ...values,
    // Sur une remorque, pas de compteur : ces champs ne sont pas proposés. Par an ou au total, l'API stocke le total.
    ...(truck && kmMode === 'year' ? { contractKmPerYear: contractKm ?? null } : { contractKm: truck ? contractKm ?? null : null }),
    contractStartKm: truck ? values.contractStartKm ?? null : null,
  });

  return (
    <Loaded query={query}>
      {({ lease }) => {
        const editing = dialog === 'edit' ? lease : null;
        const open = lease && lease.status !== 'CLOSED' ? lease : null;
        return (
          <>
            {!lease
              ? (
                <Section>
                  <EmptyState icon={KeyRound} text={`Ce ${truck ? 'camion' : 'véhicule'} n'est pas en location (achat).`}>
                    {canEdit && <Button type="primary" onClick={() => setDialog('new')}>Déclarer un contrat LLD / LOA</Button>}
                  </EmptyState>
                </Section>
              )
              : <Contract lease={lease} canEdit={canEdit} onEdit={() => setDialog('edit')} onEnd={() => setDialog('end')} onNew={() => setDialog('new')}
                  onRemove={() => confirm(
                    'Supprimer ce contrat ?',
                    "À utiliser seulement pour corriger une erreur de saisie. Le véhicule repasse en « achat » sur la fiche coûts, à revoir par la comptabilité. Pour un contrat réellement terminé (restitution, rachat, prolongation), utilisez « Terminer le contrat » : l'historique est gardé. L'ancien contrat reste lisible dans le journal d'audit.",
                    () => run(() => api.delete(path), 'Contrat supprimé'), true,
                  )} />}
            {(canEdit || lease) && <DocumentsPanel path={`${path}/documents`} addPath={`/${kind}/${id}/documents`} itemPath="/vehicle-documents" labels={LEASE_DOCUMENTS} canEdit={canEdit} required={['CONTRAT_LOCATION']} title="Documents du contrat" />}

            <FormModal<FormValues>
              title={editing ? 'Modifier le contrat' : 'Déclarer un contrat LLD / LOA'}
              open={dialog === 'edit' || dialog === 'new'}
              onClose={close}
              pending={pending}
              width={640}
              initialValues={editing ? formOf(editing) : { holding: 'LLD', kmMode: 'total' }}
              onSubmit={(values, opened) => run(async () => {
                // L'API remplace le contrat en entier : on repart de sa version actuelle et on n'y change que ce qui a été modifié ici
                const latest = editing && (await api.get<Detail>(path)).lease;
                await api.put(path, toBody(latest ? { ...formOf(latest), ...changed(opened, values) } : values));
              }, 'Contrat enregistré')}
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
                <Form.Item name="monthlyRentCents" label="Loyer mensuel HT" rules={[...required, ...atMost('monthlyRentCents')]} style={{ flex: 1 }}
                  extra="Le même que sur la fiche coûts."><EuroInput /></Form.Item>
              </Flex>
              <Form.Item noStyle shouldUpdate={(a: FormValues, b: FormValues) => a.rentStartDate !== b.rentStartDate || a.rentMonths !== b.rentMonths}>
                {({ getFieldValue }) => {
                  const end = endOf(getFieldValue('rentStartDate') as string | null, getFieldValue('rentMonths') as number | null);
                  return end && <Alert type="info" showIcon style={{ marginBottom: 16 }} title={`Fin du contrat : ${end.format('DD/MM/YYYY')}`} />;
                }}
              </Form.Item>
              {truck && (
                <>
                  <Form.Item name="kmMode" label="Km contractuels" style={{ marginBottom: 8 }}>
                    <Radio.Group optionType="button" options={[{ value: 'total', label: 'Au total (durée du contrat)' }, { value: 'year', label: 'Par an' }]} />
                  </Form.Item>
                  <Flex gap="middle">
                    <Form.Item noStyle shouldUpdate={(a: FormValues, b: FormValues) => a.kmMode !== b.kmMode || a.rentMonths !== b.rentMonths || a.contractKm !== b.contractKm}>
                      {({ getFieldValue }) => {
                        const perYear = getFieldValue('kmMode') === 'year';
                        const months = getFieldValue('rentMonths') as number | undefined;
                        const entered = getFieldValue('contractKm') as number | undefined;
                        return (
                          <Form.Item name="contractKm" label={perYear ? 'Km par an' : 'Km sur la durée totale'} rules={atMost(perYear ? 'contractKmPerYear' : 'contractKm')} style={{ flex: 1 }}
                            extra={perYear && entered && months ? `Soit ${km(Math.round((entered * months) / 12))} sur le contrat (c'est le total qui est enregistré).` : undefined}>
                            <IntInput suffix={perYear ? 'km/an' : 'km'} min={1} />
                          </Form.Item>
                        );
                      }}
                    </Form.Item>
                    <Form.Item name="contractStartKm" label="Compteur au début" rules={atMost('contractStartKm')} style={{ flex: 1 }}><IntInput suffix="km" /></Form.Item>
                    <Form.Item name="extraKmMc" label="Coût du km supplémentaire" rules={atMost('extraKmMc')} style={{ flex: 1 }}><McInput suffix="€/km" /></Form.Item>
                  </Flex>
                </>
              )}
              {!truck && <Form.Item name="extraKmMc" label="Coût du km supplémentaire" rules={atMost('extraKmMc')} style={{ maxWidth: 240 }}><McInput suffix="€/km" /></Form.Item>}
              <Flex gap="middle">
                <Form.Item name="contactName" label="Contact" style={{ flex: 1 }}><Input maxLength={120} /></Form.Item>
                <Form.Item name="contactPhone" label="Téléphone" style={{ flex: 1 }}><Input maxLength={30} /></Form.Item>
                <Form.Item name="contactEmail" label="E-mail" style={{ flex: 1 }} rules={[{ type: 'email', message: 'Adresse e-mail invalide' }]}><Input maxLength={120} /></Form.Item>
              </Flex>
            </FormModal>

            {open && (
              <FormModal<EndValues>
                title="Terminer le contrat"
                okText="Terminer le contrat"
                open={dialog === 'end'}
                onClose={close}
                pending={pending}
                width={600}
                initialValues={{ outcome: 'RETURNED', retireVehicle: true, date: dayjs().format('YYYY-MM-DD'), monthlyRentCents: open.monthlyRentCents, endDate: endOf(toDay(open.startDate), (open.durationMonths ?? 0) + 12)?.format('YYYY-MM-DD') }}
                onSubmit={({ outcome, date, note, retireVehicle, purchasePriceCents, amortizationYears, residualValueCents, endDate, monthlyRentCents }) => run(() => api.post(`${path}/end`, emptyToNull(
                  outcome === 'RETURNED' ? { outcome, date, note, retireVehicle: !!retireVehicle }
                    : outcome === 'PURCHASED' ? { outcome, date, note, purchasePriceCents, amortizationYears, residualValueCents: residualValueCents ?? null }
                      : { outcome, endDate, monthlyRentCents, note },
                )), 'Contrat mis à jour')}
              >
                <Form.Item name="outcome" label="Issue du contrat" rules={required}>
                  <Radio.Group style={{ display: 'grid', gap: 8 }}>
                    <Radio value="RETURNED">Véhicule restitué <span className="muted">: la fiche coûts devient inactive, l'historique est gardé</span></Radio>
                    {open.holding === 'LOA' && <Radio value="PURCHASED">Option d'achat levée <span className="muted">: le véhicule passe en achat, amorti</span></Radio>}
                    <Radio value="EXTENDED">Prolongation <span className="muted">: nouvelle fin et nouveau loyer</span></Radio>
                  </Radio.Group>
                </Form.Item>
                <Form.Item noStyle shouldUpdate={(a: EndValues, b: EndValues) => a.outcome !== b.outcome}>
                  {({ getFieldValue }) => {
                    const outcome = getFieldValue('outcome') as EndValues['outcome'];
                    if (outcome === 'EXTENDED') {
                      return (
                        <Flex gap="middle">
                          <Form.Item name="endDate" label="Nouvelle fin" rules={required} style={{ flex: 1 }}
                            extra={`Fin actuelle : ${day(open.endDate)}. Une durée en mois entiers (la veille d'un anniversaire du début).`}><DayPicker /></Form.Item>
                          <Form.Item name="monthlyRentCents" label="Nouveau loyer mensuel HT" rules={[...required, ...atMost('monthlyRentCents')]} style={{ flex: 1 }}
                            extra="Il remplace le loyer de la fiche coûts."><EuroInput /></Form.Item>
                        </Flex>
                      );
                    }
                    return (
                      <>
                        <Form.Item name="date" label={outcome === 'PURCHASED' ? 'Date du rachat' : 'Date de restitution'} rules={required} style={{ maxWidth: 220 }}><DayPicker /></Form.Item>
                        {outcome === 'RETURNED' && (
                          <Form.Item name="retireVehicle" valuePropName="checked" extra="Il n'apparaît plus parmi les véhicules disponibles ; son historique est gardé. Refusé s'il est encore affecté à un conducteur.">
                            <Checkbox>Passer le véhicule en « Retiré »</Checkbox>
                          </Form.Item>
                        )}
                        {outcome === 'PURCHASED' && (
                          <Flex gap="middle">
                            <Form.Item name="purchasePriceCents" label="Prix de rachat HT" rules={[...required, ...atMost('purchasePriceCents')]} style={{ flex: 1 }}><EuroInput /></Form.Item>
                            <Form.Item name="amortizationYears" label="Amorti sur" rules={required} style={{ flex: 1 }}><IntInput suffix="ans" min={1} max={30} /></Form.Item>
                            <Form.Item name="residualValueCents" label="Valeur de revente" rules={atMost('residualValueCents')} style={{ flex: 1 }}><EuroInput /></Form.Item>
                          </Flex>
                        )}
                      </>
                    );
                  }}
                </Form.Item>
                <Form.Item name="note" label="Remarque (facultative)"><Input.TextArea rows={2} maxLength={500} /></Form.Item>
                <Alert type="info" showIcon title="La comptabilité est invitée à revoir la fiche coûts du véhicule." />
              </FormModal>
            )}
          </>
        );
      }}
    </Loaded>
  );
}

function Contract({ lease, canEdit, onEdit, onEnd, onNew, onRemove }: { lease: Lease; canEdit: boolean; onEdit: () => void; onEnd: () => void; onNew: () => void; onRemove: () => void }) {
  const closed = lease.status === 'CLOSED';
  const pace = lease.monthsElapsed !== null && lease.durationMonths ? lease.monthsElapsed / lease.durationMonths : undefined;
  const due = lease.daysLeft === null ? null : lease.daysLeft < 0 ? `terminé depuis ${-lease.daysLeft} jour${lease.daysLeft < -1 ? 's' : ''}` : lease.daysLeft === 0 ? "dernier jour aujourd'hui" : `dans ${lease.daysLeft} jour${lease.daysLeft > 1 ? 's' : ''}`;
  const over = lease.projectedKm !== null && lease.contractKm !== null && lease.projectedKm > lease.contractKm;
  return (
    <Section
      title={<Flex gap="small" align="center">Contrat {lease.holding}{lease.lessor && ` - ${lease.lessor}`}<StatusTag labels={LEASE_STATUS} value={lease.status} /></Flex>}
      extra={canEdit && (
        <Flex gap="small" wrap>
          <Button danger type="text" onClick={onRemove}>Supprimer (erreur de saisie)</Button>
          {closed
            ? <Button type="primary" onClick={onNew}>Déclarer un nouveau contrat</Button>
            : (
              <>
                <Button onClick={onEdit}>Modifier</Button>
                <Button type="primary" onClick={onEnd}>Terminer le contrat</Button>
              </>
            )}
        </Flex>
      )}
    >
      {closed && (
        <Alert type="info" showIcon style={{ marginBottom: 16 }}
          title={`Contrat terminé le ${day(lease.closedOn)} : ${(LEASE_OUTCOME[lease.outcome ?? ''] ?? '').toLowerCase()}`}
          description={(
            <>
              {lease.outcome === 'RETURNED' && "La fiche coûts du véhicule est inactive : elle ne compte plus dans le prix de revient. L'historique est gardé."}
              {lease.outcome === 'PURCHASED' && lease.purchase && `Prix de rachat ${lease.purchase.priceCents !== null ? eur(lease.purchase.priceCents) : '-'} HT, amorti sur ${lease.purchase.amortizationYears ?? '-'} ans (fiche coûts en achat).`}
              {lease.closeNote && <div>{lease.closeNote}</div>}
            </>
          )} />
      )}
      {lease.status === 'ENDED' && <Alert type="error" showIcon style={{ marginBottom: 16 }} title="Contrat échu" description="La date de fin est dépassée : prolongez le contrat, rachetez ou restituez le véhicule (« Terminer le contrat »)." />}
      {lease.status === 'INCOMPLETE' && <Alert type="warning" showIcon style={{ marginBottom: 16 }} title="Dates à compléter" description="Renseignez le début et la durée pour suivre l'échéance." />}
      {!closed && (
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
      )}
      <Descriptions bordered size="small" column={twoColumns('xl')} items={[
        { label: 'Organisme', children: lease.lessor || '-' },
        { label: 'N° de contrat', children: lease.contractNumber || '-' },
        { label: closed && lease.outcome === 'PURCHASED' ? 'Dernier loyer mensuel HT' : 'Loyer mensuel HT', children: <>{eur(lease.monthlyRentCents)} {!closed && <span className="muted">(alimente le prix de revient)</span>}</> },
        { label: 'Durée', children: lease.durationMonths ? `${lease.durationMonths} mois` : '-' },
        { label: 'Début', children: day(lease.startDate) },
        { label: 'Fin', children: lease.endDate ? <>{day(lease.endDate)} {!closed && <span className="muted">({due})</span>}</> : '-' },
        ...(lease.kind === 'truck'
          ? [
              { label: 'Km contractuels', children: lease.contractKm ? <>{km(lease.contractKm)}{lease.contractKmPerYear && lease.durationMonths !== 12 ? <span className="muted"> (soit {km(lease.contractKmPerYear)} par an)</span> : null}</> : '-' },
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
