import { Button, Progress } from 'antd';
import { ChevronDown, ChevronUp, Circle, CircleCheck } from 'lucide-react';
import { Link } from 'react-router';
import { useApi } from '../api';
import { useUser } from '../auth';
import { useOnboarding } from '../onboarding';
import { BLUE, GREEN } from '../tokens';
import type { Client, Driver, Invoice, Mission, Page, Quote, SessionUser, Vehicle, Waybill } from '../types';

interface Step {
  label: string;
  /** Absent : pas encore d'écran pour cette tâche. */
  to?: string;
  /** `undefined` : réponse attendue. */
  done?: boolean;
}

/** Carte « Premiers pas » (ONBOARDING.md, B3) : chaque tâche se coche seule, d'après les données. Elle disparaît une fois finie. */
export default function FirstSteps() {
  const user = useUser();
  const { folded, save, visited } = useOnboarding(user.id);
  const steps = useSteps(user, visited);
  const done = steps.filter((step) => step.done).length;
  if (steps.some((step) => step.done === undefined) || done === steps.length) return null;
  return (
    <section className="first-steps" aria-label="Premiers pas">
      <header>
        <strong>Premiers pas</strong>
        <Progress percent={Math.round((done / steps.length) * 100)} format={() => `${done} / ${steps.length}`} strokeColor={BLUE} status="normal" aria-label="Avancement des premiers pas" style={{ flex: 1, margin: 0, maxWidth: 320 }} />
        <Button type="text" icon={folded ? <ChevronDown /> : <ChevronUp />} aria-expanded={!folded} onClick={() => save({ folded: !folded })}>{folded ? 'Afficher' : 'Replier'}</Button>
      </header>
      {!folded && (
        <ol>
          {steps.map(({ label, to, done: checked }) => (
            <li key={label}>
              {checked ? <CircleCheck style={{ color: GREEN }} aria-label="Fait" /> : <Circle aria-label="À faire" />}
              {checked || !to ? <span className={checked ? 'step-done' : undefined}>{label}</span> : <Link to={to}>{label}</Link>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function useSteps({ role }: SessionUser, visited: string[]): Step[] {
  const admin = role === 'SUPER_ADMIN';
  const one = { pageSize: 1 };
  const company = useApi<Record<string, string>>('/settings/company', { enabled: admin });
  const users = useApi<Page<{ role: string }>>('/users', { params: { pageSize: 200 }, enabled: admin });
  const drivers = useApi<Page<Driver>>('/drivers', { params: { pageSize: 200 }, enabled: admin || role === 'RH' });
  const trucks = useApi<Page<Vehicle>>('/trucks', { params: { pageSize: 200 }, enabled: admin || role === 'PARC' });
  const trailers = useApi<Page<Vehicle>>('/trailers', { params: { pageSize: 200 }, enabled: admin || role === 'PARC' });
  const missions = useApi<Page<Mission>>('/missions', { params: { pageSize: 200 }, enabled: admin || role === 'EXPLOITATION' });
  const waybills = useApi<Page<Waybill>>('/waybills', { params: { status: 'ASSIGNED', ...one }, enabled: role === 'EXPLOITATION' });
  const clients = useApi<Client[]>('/clients', { enabled: role === 'COMPTA' });
  const quotes = useApi<Page<Quote>>('/quotes', { params: one, enabled: role === 'COMPTA' });
  const invoices = useApi<Page<Invoice>>('/invoices', { params: { status: 'ISSUED', ...one }, enabled: role === 'COMPTA' });

  const some = (page?: Page<unknown>) => page && page.total > 0;
  switch (role) {
    case 'SUPER_ADMIN':
      return [
        { label: 'Compléter les informations de la société (mentions de facture)', to: '/parametres', done: company.data && !Object.values(company.data).includes('À COMPLÉTER') },
        { label: 'Créer les comptes du bureau', done: users.data?.items.some((u) => u.role !== 'SUPER_ADMIN' && u.role !== 'CONDUCTEUR') },
        { label: "Créer un premier conducteur et lui donner son code d'activation", to: '/conducteurs', done: some(drivers.data) },
        { label: 'Ajouter un camion et une remorque', to: some(trucks.data) ? '/remorques' : '/camions', done: trucks.data && trailers.data && some(trucks.data) && some(trailers.data) },
        { label: 'Créer une première mission', to: '/missions', done: some(missions.data) },
      ];
    case 'EXPLOITATION':
      return [
        { label: 'Affecter une mission à un conducteur', to: '/missions', done: missions.data?.items.some((m) => m.driver) },
        { label: 'Ouvrir la carte live', to: '/carte', done: visited.includes('/carte') },
        { label: 'Rattacher une lettre de voiture', to: '/lettres-de-voiture', done: some(waybills.data) },
      ];
    case 'RH':
      return [
        { label: "Créer un conducteur et lui donner son code d'activation", to: '/conducteurs', done: some(drivers.data) },
        { label: "Ajouter la copie d'un document", to: '/conducteurs', done: drivers.data?.items.some((d) => d.documents.some((doc) => doc.fileId)) },
        { label: 'Consulter les échéances des documents', to: '/alertes-documents', done: visited.includes('/alertes-documents') },
      ];
    case 'PARC':
      return [
        { label: 'Ajouter un camion', to: '/camions', done: some(trucks.data) },
        { label: 'Ajouter une remorque', to: '/remorques', done: some(trailers.data) },
        { label: "Enregistrer les documents de chaque camion", to: '/camions', done: trucks.data?.items.filter((t) => t.status !== 'RETIRED').every((t) => t.documentStatus) },
      ];
    case 'COMPTA':
      return [
        { label: 'Ajouter un client', to: '/clients', done: clients.data && clients.data.length > 0 },
        { label: 'Faire un devis', to: '/devis', done: some(quotes.data) },
        { label: 'Émettre une facture', to: '/factures', done: some(invoices.data) },
        { label: 'Consulter les lettres de voiture à facturer', to: '/lettres-de-voiture', done: visited.includes('/lettres-de-voiture') },
      ];
    default:
      return [];
  }
}
