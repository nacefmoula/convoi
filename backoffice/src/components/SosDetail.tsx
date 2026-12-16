import { Button, Flex, Form, Input } from 'antd';
import { Phone, Siren, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, useAction } from '../api';
import { dateTime, driverName, fromNow } from '../format';
import { SOS_NATURE } from '../labels';
import type { Alert } from '../types';
import { FileView } from './files';
import { FormModal, StatusTag } from './ui';

/** SOS ouvert sur la carte : appeler, voir les photos, prendre en charge puis clôturer. */
export default function SosDetail({ sos, phone, onClose }: { sos: Alert; phone?: string | null; onClose: () => void }) {
  const { run, pending } = useAction();
  const [closing, setClosing] = useState(false);
  const open = sos.status === 'OPEN';
  return (
    <section className="map-detail" aria-label={`SOS de ${driverName(sos.driver)}`}>
      <Button type="text" size="small" icon={<X />} aria-label="Fermer" onClick={onClose} style={{ position: 'absolute', top: 12, right: 12 }} />
      <h2><Link to={`/conducteurs/${sos.driverId}`}>{driverName(sos.driver)}</Link></h2>
      <Flex gap="small" wrap>
        <StatusTag tone="sos" icon={Siren}>SOS {sos.sosNature && SOS_NATURE[sos.sosNature]}</StatusTag>
        {!open && <StatusTag tone="blue">Pris en charge</StatusTag>}
      </Flex>
      <p>Envoyé le {dateTime(sos.createdAt)} ({fromNow(sos.createdAt)}).{sos.description && <><br />{sos.description}</>}</p>
      <Flex vertical gap="small">
        {phone
          ? <Button type={open ? 'default' : 'primary'} block icon={<Phone />} href={`tel:${phone.replace(/\s/g, '')}`}>Appeler le {phone}</Button>
          : <span className="muted">Aucun numéro de téléphone sur sa fiche.</span>}
        {open
          ? <Button type="primary" danger block loading={pending} onClick={() => void run(() => api.post(`/alerts/${sos.id}/take`), 'SOS pris en charge')}>Prendre en charge</Button>
          : <Button block onClick={() => setClosing(true)}>Clôturer</Button>}
      </Flex>
      <h3>Photos ({sos.photos.length})</h3>
      {sos.photos.length
        ? <Flex gap="small" wrap>{sos.photos.map(({ id }, i) => <FileView key={id} id={id} width={136} height={102} alt={`Photo ${i + 1} du SOS`} />)}</Flex>
        : <span className="muted">Aucune pour le moment. Elles s'affichent ici dès que le conducteur les envoie.</span>}
      <FormModal<{ note?: string }>
        title="Clôturer le SOS" open={closing} onClose={() => setClosing(false)} pending={pending} okText="Clôturer"
        onSubmit={({ note }) => run(() => api.post(`/alerts/${sos.id}/close`, { note: note || undefined }), 'SOS clôturé')}
      >
        <Form.Item name="note" label="Ce qui a été fait (facultatif)"><Input.TextArea rows={3} maxLength={500} /></Form.Item>
      </FormModal>
    </section>
  );
}
