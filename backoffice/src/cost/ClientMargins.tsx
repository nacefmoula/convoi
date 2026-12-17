// Tableau de bord : marge par client, à partir des devis dont une ligne est reliée à un calcul de trajet.
import { Button, Table } from 'antd';
import { Building2 } from 'lucide-react';
import { Link } from 'react-router';
import { useApi } from '../api';
import { DataTable, Loaded, ObjectCell, Section } from '../components/ui';
import { eur, pct2 } from './format';
import { MarginTag } from './QuoteCost';
import type { ClientMargin, MarginsView } from './types';

/** Chiffre d'affaires, prix de revient et marge par client ; la plus grosse marge d'abord, tri possible sur chaque colonne. */
export default function ClientMargins() {
  const query = useApi<MarginsView>('/cost/margins');
  return (
    <Section title="Marge par client">
      <Loaded query={query}>
        {({ clients, total }) => (
          <>
            <DataTable<ClientMargin & { id: string }>
              items={clients.map((c) => ({ ...c, id: c.clientId }))}
              empty="Aucun devis relié à un calcul de trajet pour l’instant."
              emptyIcon={Building2}
              emptyAction={<Link to="/devis"><Button>Ouvrir les devis</Button></Link>}
              columns={[
                { title: 'Client', render: (_, c) => <ObjectCell icon={Building2} title={c.name} detail={`${c.quotes} devis · ${c.lines} ligne${c.lines > 1 ? 's' : ''} reliée${c.lines > 1 ? 's' : ''}`} /> },
                { title: 'Chiffre d’affaires HT', align: 'right', sorter: (a, b) => a.revenueCents - b.revenueCents, render: (_, c) => eur(c.revenueCents) },
                { title: 'Prix de revient', align: 'right', sorter: (a, b) => a.costCents - b.costCents, render: (_, c) => eur(c.costCents) },
                { title: 'Marge', align: 'right', defaultSortOrder: 'descend', sorter: (a, b) => a.marginCents - b.marginCents, render: (_, c) => <strong>{eur(c.marginCents)}</strong> },
                { title: 'Marge en %', align: 'right', sorter: (a, b) => (a.marginPercent ?? -Infinity) - (b.marginPercent ?? -Infinity), render: (_, c) => pct2(c.marginPercent) },
                { title: '', render: (_, c) => <MarginTag level={c.level} /> },
              ]}
              summary={() => clients.length > 1 && (
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0}><strong>Ensemble des clients</strong></Table.Summary.Cell>
                  <Table.Summary.Cell index={1} align="right"><strong>{eur(total.revenueCents)}</strong></Table.Summary.Cell>
                  <Table.Summary.Cell index={2} align="right"><strong>{eur(total.costCents)}</strong></Table.Summary.Cell>
                  <Table.Summary.Cell index={3} align="right"><strong>{eur(total.marginCents)}</strong></Table.Summary.Cell>
                  <Table.Summary.Cell index={4} align="right"><strong>{pct2(total.marginPercent)}</strong></Table.Summary.Cell>
                  <Table.Summary.Cell index={5}><MarginTag level={total.level} /></Table.Summary.Cell>
                </Table.Summary.Row>
              )}
            />
            <p className="muted" style={{ marginTop: 12, marginBottom: 0 }}>
              Devis envoyés, acceptés ou convertis en facture, et seulement leurs lignes reliées à un calcul de trajet (les brouillons et les devis refusés ne comptent pas).
              Le prix de revient d’une ligne est celui du calcul multiplié par la quantité. Information interne : jamais sur le PDF du client.
            </p>
          </>
        )}
      </Loaded>
    </Section>
  );
}
