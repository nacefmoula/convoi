import { Alert, Button, DatePicker, Descriptions, Flex } from 'antd';
import dayjs from 'dayjs';
import { Download, FileText, HandCoins, Wallet } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useApi, withParams } from '../api';
import FigureTile from '../components/FigureTile';
import { useDownload } from '../components/files';
import Pennylane from '../components/Pennylane';
import { Loaded, PageHeader, PageTabs, Section } from '../components/ui';
import { eur } from '../cost/format';
import { count } from '../format';
import type { AccountingSummary, PennylaneState } from '../types';

/** Comptabilité (COMPTA) : export du mois en ZIP, toujours disponible ; liaison Pennylane si le serveur a un jeton. */
export default function AccountingPage() {
  const [search, setSearch] = useSearchParams(); // ?onglet=... et ?vue=... (liste Pennylane)
  const pennylane = useApi<PennylaneState>('/pennylane/status', { every: 60 });
  const state = pennylane.data?.available ? pennylane.data : null;
  const tab = search.get('onglet') ?? (state ? 'pennylane' : 'export');
  const exportTab = { key: 'export', label: 'Export du mois', children: <MonthExport /> };
  return (
    <>
      <PageHeader title="Comptabilité" subtitle={state ? (state.enabled ? `Pennylane : dossier « ${state.companyName} ». ${state.automatic ? 'Envoi automatique.' : 'Vous choisissez ce qui part.'}` : 'La liaison Pennylane est prête, mais pas encore activée.') : 'Factures, avoirs et charges du mois, prêts pour l’expert-comptable.'} />
      {pennylane.isPending ? <Loaded query={pennylane}>{() => null}</Loaded> : state ? (
        <PageTabs
          activeKey={tab}
          onChange={(onglet) => setSearch({ onglet }, { replace: true })}
          destroyOnHidden
          items={[{ key: 'pennylane', label: 'Pennylane', children: <Pennylane state={state} /> }, exportTab]}
        />
      ) : <MonthExport />}
    </>
  );
}

/** Le mois dernier par défaut : c'est celui que l'on transmet. */
function MonthExport() {
  const [month, setMonth] = useState(dayjs().subtract(1, 'month').format('YYYY-MM'));
  const query = useApi<AccountingSummary>('/accounting-export/summary', { params: { month } });
  const { download, pending } = useDownload();
  return (
    <>
      <Flex gap={8} align="center" wrap style={{ marginBottom: 16 }}>
        <DatePicker picker="month" aria-label="Mois à exporter" format="MM/YYYY" allowClear={false} value={dayjs(`${month}-01`)} disabledDate={(d) => d.isAfter(dayjs(), 'month')} onChange={(value) => value && setMonth(value.format('YYYY-MM'))} />
        <Button type="primary" icon={<Download />} loading={pending} onClick={() => void download(withParams('/accounting-export', { month }), `comptabilite-${month}.zip`)}>Télécharger le ZIP</Button>
      </Flex>
      <Loaded query={query}>
        {(s) => (
          <>
            <div className="figures">
              <FigureTile icon={<FileText />} tone="blue" title="Factures TTC" value={eur(s.invoicesTtcCents)} note={`${count(s.invoices, 'facture')}, ${count(s.creditNotes, 'avoir')} pour ${eur(s.creditNotesTtcCents)}`} />
              <FigureTile icon={<Wallet />} tone="green" title="Règlements reçus" value={eur(s.paymentsCents)} note={count(s.payments, 'règlement')} />
              <FigureTile icon={<HandCoins />} tone="neutral" title="Charges TTC" value={eur(s.chargesTtcCents)} note={count(s.charges, 'charge')} />
            </div>
            {s.chargesWithoutReceipt > 0 && <Alert type="warning" showIcon style={{ marginBottom: 16 }} title={`${count(s.chargesWithoutReceipt, 'charge')} sans justificatif ce mois-ci`} description="Elles figurent dans le tableau avec la mention « manquant ». Ajoutez les justificatifs depuis la page Charges avant l’export, si possible." />}
            <Section title="Dans l’archive">
              <Descriptions column={1} size="small" items={[
                { label: 'factures-et-avoirs.csv', children: 'Une ligne par facture ou avoir : client, montants par taux de TVA, totaux.' },
                { label: 'reglements.csv', children: 'Les paiements reçus dans le mois.' },
                { label: 'charges.csv', children: 'Les charges de la société, hors charges annulées.' },
                { label: 'factures', children: 'Le PDF de chaque facture et avoir, lettres de voiture jointes.' },
                { label: 'charges', children: 'Les justificatifs, en PDF.' },
              ]} />
            </Section>
          </>
        )}
      </Loaded>
    </>
  );
}
