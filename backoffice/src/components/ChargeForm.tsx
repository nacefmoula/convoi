import { App, AutoComplete, Col, Form, Input, InputNumber, Row, Select } from 'antd';
import { api, changed, errorCode, toForm, useAction, useApi } from '../api';
import { useUser } from '../auth';
import { toCents } from '../cost/format';
import { useSendIds } from '../sending';
import { fullName, toDay, todayIso } from '../format';
import { CHARGE_PAYMENT, options } from '../labels';
import type { Charge, ChargeNature } from '../types';
import { DayPicker, FileInput, FormModal, required, useNotice } from './ui';

interface Values {
  spentOn: string;
  natureId: string;
  supplier: string;
  amount: number;
  vat?: number | null;
  payment: string;
  paidBy: string;
  comment?: string;
  file?: File;
}

/** Créer ou corriger une charge. Un doublon probable demande une confirmation avant l'enregistrement. */
export default function ChargeForm({ charge, onClose, onSaved }: { charge?: Charge; onClose: () => void; onSaved?: (id: string) => void }) {
  const user = useUser();
  const natures = useApi<ChargeNature[]>('/charge-natures');
  const { run, pending } = useAction();
  const { message } = App.useApp();
  const notice = useNotice();
  const ids = useSendIds(); // renvoyer après une coupure ne crée pas de deuxième charge

  const toBody = ({ amount, vat, ...values }: Partial<Values>) => ({
    ...values,
    ...(amount === undefined ? {} : { amountTtcCents: toCents(amount) }),
    ...(vat === undefined ? {} : { vatCents: vat === null ? null : toCents(vat) }),
  });
  const send = (values: Values, opened: object, confirmDuplicate?: boolean) => (charge
    ? api.patch<Charge>(`/charges/${charge.id}`, toForm({ ...toBody(changed(opened, values)), confirmDuplicate }))
    : api.post<Charge>('/charges', toForm({ ...toBody(values), confirmDuplicate, requestId: ids.of(values) })));
  const save = async (values: Values, opened: object) => {
    let saved: Charge | undefined;
    const done = await run(async () => {
      try {
        saved = await send(values, opened);
      } catch (error) {
        if (!(error instanceof Error) || errorCode(error) !== 'CHARGE_DUPLICATE') throw error;
        const again = await notice('confirm', { title: 'Cette charge existe peut-être déjà', content: `${error.message}. L’enregistrer quand même ?`, okText: 'Enregistrer quand même', cancelText: 'Revenir au formulaire' });
        if (again) saved = await send(values, opened, true);
      }
    });
    if (!done || !saved) return false;
    void message.success(charge ? 'Charge modifiée' : 'Charge enregistrée');
    onSaved?.(saved.id);
    return true;
  };

  return (
    <FormModal<Values>
      title={charge ? 'Modifier la charge' : 'Ajouter une charge'} open onClose={onClose} pending={pending} width={640} onSubmit={save}
      initialValues={charge
        ? { spentOn: toDay(charge.spentOn), natureId: charge.nature.id, supplier: charge.supplier, amount: charge.amountTtcCents / 100, vat: charge.vatCents === null ? null : charge.vatCents / 100, payment: charge.payment, paidBy: charge.paidBy, comment: charge.comment ?? '' }
        : { spentOn: todayIso(), payment: 'CARD', paidBy: 'Société' }}
    >
      <Row gutter={16}>
        <Col xs={24} sm={12}><Form.Item name="spentOn" label="Date" rules={required}><DayPicker max={todayIso()} /></Form.Item></Col>
        <Col xs={24} sm={12}>
          <Form.Item name="natureId" label="Nature" rules={required}>
            <Select loading={natures.isPending} placeholder="Choisir" options={natures.data?.filter((n) => n.active || n.id === charge?.nature.id).map((n) => ({ value: n.id, label: n.label }))} />
          </Form.Item>
        </Col>
      </Row>
      <Form.Item name="supplier" label="Fournisseur" rules={[...required, { whitespace: true, message: 'Champ obligatoire' }]}><Input maxLength={120} placeholder="Nom écrit sur le ticket ou la facture" /></Form.Item>
      <Row gutter={16}>
        <Col xs={24} sm={12}>
          <Form.Item name="amount" label="Montant TTC" rules={required}><InputNumber min={0.01} max={1_000_000} precision={2} decimalSeparator="," suffix="€" style={{ width: '100%' }} /></Form.Item>
        </Col>
        <Col xs={24} sm={12}>
          <Form.Item name="vat" label="Dont TVA (facultatif)" dependencies={['amount']} rules={[({ getFieldValue }) => ({
            validator: (_, vat?: number | null) => (vat == null || getFieldValue('amount') == null || vat < getFieldValue('amount') ? Promise.resolve() : Promise.reject(new Error('Inférieure au montant TTC'))),
          })]}><InputNumber min={0} max={1_000_000} precision={2} decimalSeparator="," suffix="€" style={{ width: '100%' }} /></Form.Item>
        </Col>
        <Col xs={24} sm={12}><Form.Item name="payment" label="Moyen de paiement" rules={required}><Select options={options(CHARGE_PAYMENT)} /></Form.Item></Col>
        <Col xs={24} sm={12}><Form.Item name="paidBy" label="Payé par" rules={[...required, { whitespace: true, message: 'Champ obligatoire' }]}><AutoComplete maxLength={80} options={[{ value: 'Société' }, { value: fullName(user) }]} /></Form.Item></Col>
      </Row>
      <Form.Item noStyle dependencies={['natureId']}>
        {({ getFieldValue }) => {
          const nature = natures.data?.find((n) => n.id === getFieldValue('natureId'));
          return (
            <Form.Item name="comment" label={nature?.requiresComment ? 'Commentaire' : 'Commentaire (facultatif)'} extra={nature?.requiresComment ? `Nature « ${nature.label} » : précisez la dépense.` : undefined}
              rules={nature?.requiresComment ? [...required, { whitespace: true, message: 'Champ obligatoire' }] : undefined}>
              <Input.TextArea rows={2} maxLength={500} />
            </Form.Item>
          );
        }}
      </Form.Item>
      <Form.Item name="file" label={charge?.receipt ? 'Remplacer le justificatif' : 'Justificatif'} extra="Photo (JPEG, PNG) ou PDF, 10 Mo au maximum. Sans justificatif, la charge reste « à vérifier »." style={{ marginBottom: 0 }}>
        <FileInput accept="image/jpeg,image/png,application/pdf" />
      </Form.Item>
    </FormModal>
  );
}
