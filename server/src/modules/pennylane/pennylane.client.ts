import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { baseUrl } from '../../common/text-key';

/** API Entreprise v2, https://pennylane.readme.io (aucun champ inventé : tout vient de la documentation officielle). */
export const PENNYLANE_URL = 'https://app.pennylane.com/api/external/v2';

/** Pennylane accepte 25 requêtes par 5 secondes et par jeton : on garde une marge. */
const WINDOW_MS = 5_000;
const MAX_PER_WINDOW = 20;
const TIMEOUT_MS = 30_000;
/** Au-delà, on n'attend pas sur place : le document repart plus tard. */
const MAX_WAIT_MS = 15_000;
const MAX_WAITS = 3;

/**
 * AUTH : jeton refusé, tout s'arrête. TEMPORARY : panne ou limite atteinte, on réessaie seul. CONFLICT : existe déjà ou fichier pas encore prêt.
 * PERMANENT : demande refusée, à corriger.
 */
export type FailureKind = 'AUTH' | 'TEMPORARY' | 'CONFLICT' | 'PERMANENT';

export class PennylaneError extends Error {
  constructor(message: string, readonly kind: FailureKind, readonly status?: number, readonly retryAfterMs?: number) {
    super(message);
  }

  /** Réponse perdue pendant une création : Pennylane l'a peut-être enregistrée. */
  uncertain = false;
}

export interface PennylaneCompany {
  id: string;
  name: string;
  /** SIREN du dossier, s'il est renseigné. */
  registration: string | null;
}
export interface RemoteContact {
  id: number;
  name?: string | null;
  reg_no?: string | null;
  external_reference?: string | null;
}
export interface RemoteInvoice {
  id: number;
  invoice_number?: string | null;
  external_reference?: string | null;
  currency_amount?: string | null;
  amount?: string | null;
  status?: string | null;
  paid?: boolean | null;
  remaining_amount_with_tax?: string | null;
}
interface Filter {
  field: string;
  operator: 'eq' | 'start_with';
  value: string;
}
type Json = Record<string, unknown>;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Appels à Pennylane, un par un. Le jeton ne sort jamais d'ici : ni réponse de l'API, ni journal, ni message d'erreur. */
@Injectable()
export class PennylaneClient {
  private readonly token: string;
  private readonly base: string;
  private calls: number[] = [];

  constructor(config: ConfigService) {
    this.token = (config.get<string>('PENNYLANE_API_TOKEN') ?? '').trim();
    this.base = baseUrl(config.get<string>('PENNYLANE_API_URL') || PENNYLANE_URL);
  }

  get configured() {
    return this.token !== '';
  }

  // ---------- lecture ----------

  async me(): Promise<PennylaneCompany> {
    const { company } = (await this.request('GET', '/me')) as { company?: { id?: number; name?: string; reg_no?: string | null } };
    if (!company?.id) throw new PennylaneError('Pennylane n’a pas indiqué de dossier pour ce jeton', 'PERMANENT');
    return { id: String(company.id), name: company.name ?? 'Dossier sans nom', registration: company.reg_no ?? null };
  }

  findCustomers = (field: 'external_reference' | 'reg_no' | 'name', value: string) => this.find<RemoteContact>('/customers', field, value, field === 'name' ? 'start_with' : 'eq');
  findSuppliers = (field: 'external_reference' | 'name', value: string) => this.find<RemoteContact>('/suppliers', field, value, field === 'name' ? 'start_with' : 'eq');
  findCustomerInvoices = (field: 'external_reference' | 'invoice_number', value: string) => this.find<RemoteInvoice>('/customer_invoices', field, value);
  findSupplierInvoices = (field: 'external_reference', value: string) => this.find<RemoteInvoice>('/supplier_invoices', field, value);
  customerInvoice = async (id: string) => (await this.request('GET', `/customer_invoices/${encodeURIComponent(id)}`)) as unknown as RemoteInvoice;
  supplierInvoice = async (id: string) => (await this.request('GET', `/supplier_invoices/${encodeURIComponent(id)}`)) as unknown as RemoteInvoice;

  // ---------- écriture ----------

  createCustomer = (body: Json) => this.create('/company_customers', body);
  createSupplier = (body: Json) => this.create('/suppliers', body);
  importCustomerInvoice = (body: Json) => this.create('/customer_invoices/import', body);
  importSupplierInvoice = (body: Json) => this.create('/supplier_invoices/import', body);

  async upload(filename: string, content: Buffer): Promise<string> {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(content)], { type: 'application/pdf' }), filename);
    form.append('filename', filename);
    return this.idOf(await this.request('POST', '/file_attachments', { form }));
  }

  private async create(path: string, body: Json) {
    return this.idOf(await this.request('POST', path, { json: body }));
  }

  /** Sans identifiant, impossible de savoir ce qui a été créé : on repassera par la recherche. */
  private idOf(body: Json): string {
    if (typeof body.id !== 'number' && typeof body.id !== 'string') throw new PennylaneError('Réponse inattendue de Pennylane', 'TEMPORARY');
    return String(body.id);
  }

  private async find<T>(path: string, field: string, value: string, operator: Filter['operator'] = 'eq'): Promise<T[]> {
    const filter: Filter[] = [{ field, operator, value }];
    const query = new URLSearchParams({ filter: JSON.stringify(filter), limit: '100' });
    const { items } = (await this.request('GET', `${path}?${query}`)) as { items?: T[] };
    if (!Array.isArray(items)) throw new PennylaneError('Réponse inattendue de Pennylane', 'TEMPORARY');
    return items;
  }

  // ---------- transport ----------

  private async request(method: 'GET' | 'POST', path: string, body: { json?: Json; form?: FormData } = {}): Promise<Json> {
    try {
      return await this.exchange(method, path, body);
    } catch (error) {
      // Un fichier déposé deux fois est sans effet : seules les fiches et les factures comptent
      if (error instanceof PennylaneError && error.kind === 'TEMPORARY' && error.status !== 429 && body.json) error.uncertain = true;
      throw error;
    }
  }

  private async exchange(method: 'GET' | 'POST', path: string, body: { json?: Json; form?: FormData }): Promise<Json> {
    if (!this.configured) throw new PennylaneError('Aucun jeton Pennylane', 'AUTH');
    for (let waits = 0; ; waits++) {
      await this.throttle();
      const response = await this.fetch(method, path, body);
      const text = await response.text().catch(() => {
        throw new PennylaneError('Connexion à Pennylane interrompue', 'TEMPORARY');
      });
      if (response.ok) {
        try {
          const parsed = JSON.parse(text) as unknown;
          if (parsed && typeof parsed === 'object') return parsed as Json;
        } catch {
          // page d'attente ou d'erreur à la place du JSON
        }
        throw new PennylaneError('Réponse inattendue de Pennylane', 'TEMPORARY', response.status);
      }
      if (response.status === 429) {
        const wait = retryAfter(response.headers);
        if (wait <= MAX_WAIT_MS && waits < MAX_WAITS) {
          await sleep(wait);
          continue;
        }
        throw new PennylaneError('Pennylane reçoit trop de demandes', 'TEMPORARY', 429, wait);
      }
      throw this.failure(response.status, text);
    }
  }

  private async fetch(method: string, path: string, { json, form }: { json?: Json; form?: FormData }) {
    try {
      return await fetch(this.base + path, {
        method,
        headers: { Accept: 'application/json', Authorization: `Bearer ${this.token}`, ...(json ? { 'Content-Type': 'application/json' } : {}) },
        body: form ?? (json ? JSON.stringify(json) : undefined),
        redirect: 'error', // le jeton ne suit jamais une redirection vers une autre adresse
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      const late = error instanceof Error && error.name === 'TimeoutError';
      throw new PennylaneError(late ? 'Pennylane ne répond pas' : 'Pennylane est injoignable (réseau ou panne)', 'TEMPORARY');
    }
  }

  /** Jamais plus de 20 requêtes sur 5 secondes glissantes. */
  private async throttle() {
    for (;;) {
      const now = Date.now();
      this.calls = this.calls.filter((at) => at > now - WINDOW_MS);
      if (this.calls.length < MAX_PER_WINDOW) break;
      await sleep(this.calls[0] + WINDOW_MS - now + 5);
    }
    this.calls.push(Date.now());
  }

  private failure(status: number, text: string): PennylaneError {
    if (status === 401) return new PennylaneError('Pennylane refuse le jeton : il est faux, expiré ou supprimé. Créez-en un nouveau dans Pennylane', 'AUTH', status);
    if (status === 403) return new PennylaneError('Le jeton Pennylane n’a pas le droit nécessaire : cochez clients, factures clients, fichiers, fournisseurs et factures fournisseurs', 'PERMANENT', status);
    if (status === 409) return new PennylaneError(this.detail(text) || 'Existe déjà dans Pennylane', 'CONFLICT', status);
    if (status >= 500) return new PennylaneError(`Pennylane est en panne (erreur ${status})`, 'TEMPORARY', status);
    if (status === 404) return new PennylaneError('Introuvable dans Pennylane', 'PERMANENT', status);
    return new PennylaneError(`Refusé par Pennylane : ${this.detail(text) || `erreur ${status}`}`, 'PERMANENT', status);
  }

  /** Formes documentées : {"error","message","details"} ou {"error","status"}. */
  private detail(text: string): string {
    let message = '';
    try {
      const body = JSON.parse(text) as Json;
      const parts = [body.message ?? body.error, body.details && JSON.stringify(body.details)];
      message = parts.filter((p): p is string => typeof p === 'string' && p !== '').join(' ');
    } catch {
      // réponse illisible : seul le code est utile
    }
    return message.replaceAll(this.token, '***').replace(/\s+/g, ' ').slice(0, 300);
  }
}

/** Attente demandée par Pennylane, en secondes ; une minute si elle n'est pas indiquée. */
function retryAfter(headers: Headers): number {
  const seconds = Number(headers.get('retry-after') ?? Number.NaN);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.max(seconds, 0.2) * 1000 : 60_000;
}
