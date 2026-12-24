import { Injectable, Logger } from '@nestjs/common';

/** Jeu de données officiel « Prix des carburants en France – flux instantané v2 » (API Explore v2.1). */
const DEFAULT_URL =
  'https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/records';
const TIMEOUT_MS = 10_000;
/** Une station qui n'a pas mis son prix à jour depuis 14 jours n'entre pas dans la moyenne. */
const MAX_AGE_DAYS = 14;
/** Prix plausible du gazole, en €/L : au-delà, la source est considérée comme fausse. */
const MIN_EUROS = 0.5;
const MAX_EUROS = 5;

export interface FuelAverage {
  /** Prix moyen TTC du gazole, en millièmes de centime par litre (1 € = 100 000). */
  priceTtcMc: number;
  stationCount: number;
}

/** La source ne répond pas, ou pas comme prévu. Jamais bloquant : l'appelant garde la dernière valeur. */
export class FuelSourceError extends Error {}

/**
 * Lecture du prix moyen du gazole sur le site officiel (data.economie.gouv.fr).
 * Aucune donnée de l'entreprise n'est envoyée : seulement des numéros de département.
 * L'adresse peut être remplacée (`FUEL_API_URL`), ce qui permet de simuler la source dans les tests.
 */
@Injectable()
export class FuelSourceService {
  private readonly logger = new Logger(FuelSourceService.name);

  /** `departments` vide = toute la France. */
  async average(departments: string[], now = new Date()): Promise<FuelAverage> {
    const since = new Date(now.getTime() - MAX_AGE_DAYS * 86_400_000).toISOString().slice(0, 10);
    const filters = ['gazole_prix > 0', `gazole_maj >= date'${since}'`];
    // Les codes sont déjà contrôlés par le DTO ; on les revérifie ici avant de les mettre dans la requête.
    const codes = departments.filter((code) => /^[0-9AB]{2,3}$/.test(code));
    if (departments.length !== codes.length) throw new FuelSourceError('Numéro de département invalide');
    if (codes.length) filters.push(`code_departement in (${codes.map((code) => `"${code}"`).join(',')})`);

    const url = new URL(process.env.FUEL_API_URL || DEFAULT_URL);
    url.searchParams.set('select', 'avg(gazole_prix) as prix, count(*) as n');
    url.searchParams.set('where', filters.join(' and '));
    url.searchParams.set('limit', '1');

    let body: unknown;
    try {
      const response = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'transport-prix-de-revient' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new FuelSourceError(`La source a répondu ${response.status}`);
      body = await response.json();
    } catch (error) {
      if (error instanceof FuelSourceError) throw error;
      this.logger.warn(`Prix du gazole indisponible : ${error instanceof Error ? error.message : String(error)}`);
      throw new FuelSourceError('La source officielle ne répond pas');
    }

    const row = (body as { results?: { prix?: unknown; n?: unknown }[] } | null)?.results?.[0];
    const euros = Number(row?.prix);
    const stationCount = Number(row?.n);
    if (!row || !Number.isFinite(euros) || !Number.isInteger(stationCount) || stationCount < 1) {
      throw new FuelSourceError('Aucune station avec un prix récent pour cette zone');
    }
    if (euros < MIN_EUROS || euros > MAX_EUROS) throw new FuelSourceError(`Prix reçu invraisemblable (${euros} €/L)`);
    return { priceTtcMc: Math.round(euros * 100_000), stationCount };
  }
}
