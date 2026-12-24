import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App } from 'antd';
import { ApiError, errorCode, errorText, reach, readBlob, readJson } from './answer';
import { humanMessage } from './errors';
import { lightenForm } from './photos';
import type { SessionUser } from './types';

export { ApiError, errorCode, errorText };

/** Jetons conservés dans le navigateur : la session survit à un rechargement et vaut pour tous les onglets. */
const KEY = 'convoi.session';
interface Session {
  accessToken: string;
  refreshToken: string;
  user: SessionUser;
}

export const session = {
  get(): Session | null {
    try {
      return JSON.parse(localStorage.getItem(KEY) ?? 'null') as Session | null;
    } catch {
      return null;
    }
  },
  set(value: Session | null) {
    if (value) localStorage.setItem(KEY, JSON.stringify(value));
    else localStorage.removeItem(KEY);
    window.dispatchEvent(new Event('convoi:session'));
  },
};

export type Params = Record<string, string | number | boolean | null | undefined>;

/** Erreur à afficher : toujours une phrase en clair (`errors.ts`) ; la réponse d'origine reste dans `body` et dans la console, pour le dépannage. */
async function toError(response: Response): Promise<ApiError> {
  const body = (await response.json().catch(() => null)) as { message?: string | string[] } | null;
  const text = humanMessage(response.status, body?.message);
  if (text !== body?.message) console.warn(`API ${response.status} ${new URL(response.url).pathname}`, body?.message);
  return new ApiError(response.status, text, body);
}

// Un seul renouvellement à la fois, même si plusieurs requêtes échouent ensemble
let refreshing: Promise<boolean> | null = null;

async function renew(): Promise<boolean> {
  const current = session.get();
  if (!current) return false;
  const response = await reach('/api/auth/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: current.refreshToken }),
  });
  if (response.ok) {
    // Le jeton de renouvellement change à chaque usage ; absent, un autre onglet vient de le changer et celui du navigateur est le bon
    const tokens = await readJson<{ accessToken: string; refreshToken?: string }>(response);
    const latest = session.get();
    // Déconnecté (ou autre compte) entre-temps : ne pas rétablir l'ancienne session
    if (latest?.user.id !== current.user.id) return false;
    session.set({ ...latest, ...tokens });
    return true;
  }
  // Session réellement terminée ; une panne passagère de l'API ne déconnecte pas
  if (response.status === 401 || response.status === 403) {
    if (session.get()?.refreshToken === current.refreshToken) session.set(null);
    return session.get() !== null; // un autre onglet a renouvelé la session pendant ce temps : on réessaie avec ses jetons
  }
  throw await toError(response);
}

async function send(method: string, path: string, content?: unknown, retry = true, signal?: AbortSignal): Promise<Response> {
  // Photos allégées avant l'envoi ; un fichier part tel quel, le reste en JSON
  const form = content instanceof FormData ? await lightenForm(content) : undefined;
  const token = session.get()?.accessToken;
  const response = await reach(`/api${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(content !== undefined && !form ? { 'Content-Type': 'application/json' } : {}),
    },
    body: form ?? (content === undefined ? undefined : JSON.stringify(content)),
    signal,
  });
  if (response.status === 401 && token && retry) {
    // Un autre onglet a déjà renouvelé la session : il suffit de réessayer avec son jeton
    const current = session.get()?.accessToken;
    if (current && current !== token) return send(method, path, content, false, signal);
    refreshing ??= renew().finally(() => (refreshing = null));
    if (await refreshing) return send(method, path, content, false, signal);
    throw new ApiError(401, 'Session expirée, reconnectez-vous');
  }
  if (!response.ok) throw await toError(response);
  return response;
}

export function withParams(path: string, params: Params = {}): string {
  const entries = Object.entries(params).filter(([, value]) => value !== undefined && value !== null && value !== '');
  if (!entries.length) return path;
  return `${path}?${new URLSearchParams(entries.map(([key, value]) => [key, String(value)]))}`;
}

export const api = {
  get: async <T>(path: string, params?: Params, signal?: AbortSignal) => readJson<T>(await send('GET', withParams(path, params), undefined, true, signal)),
  post: async <T>(path: string, body?: unknown) => readJson<T>(await send('POST', path, body)),
  put: async <T>(path: string, body: unknown) => readJson<T>(await send('PUT', path, body)),
  patch: async <T>(path: string, body: unknown) => readJson<T>(await send('PATCH', path, body)),
  delete: async <T = void>(path: string) => readJson<T>(await send('DELETE', path)),
  blob: async (path: string) => readBlob(await send('GET', path)),
};

export async function login(email: string, password: string) {
  session.set(await readJson<Session>(await send('POST', '/auth/login', { email, password }, false)));
}

/** Première connexion : le code remis par l'administrateur sert une seule fois, pour choisir son mot de passe. */
export const activate = (email: string, code: string, password: string) => send('POST', '/auth/activate', { email, code, password }, false);

/** Change son mot de passe : les autres sessions du compte se ferment, celle-ci continue. */
export async function changePassword(currentPassword: string, newPassword: string) {
  const tokens = await api.post<Pick<Session, 'accessToken' | 'refreshToken'>>('/auth/password', { currentPassword, newPassword });
  const current = session.get();
  if (current) session.set({ ...current, ...tokens });
}

export async function logout() {
  try {
    await api.post('/auth/logout');
  } finally {
    session.set(null);
  }
}

interface QueryOptions {
  params?: Params;
  enabled?: boolean;
  /** Rafraîchissement périodique, en secondes. */
  every?: number;
}

/** Une lecture abandonne au bout de ce délai : bloquée par une coupure, elle empêcherait les suivantes, même au retour du réseau. */
const READ_TIMEOUT = 30_000;

/** Lecture coupée au bout du délai, ou dès qu'elle ne sert plus. Écrit à la main : `AbortSignal.any` manque aux navigateurs d'avant 2024. */
async function limited<T>(signal: AbortSignal, read: (stop: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  const timer = setTimeout(stop, READ_TIMEOUT);
  if (signal.aborted) stop();
  signal.addEventListener('abort', stop);
  try {
    return await read(controller.signal);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}

/** Lecture d'une route de l'API. */
export const useApi = <T>(path: string, { params, enabled, every }: QueryOptions = {}) =>
  useQuery({
    queryKey: [path, params ?? {}],
    // Une lecture remplacée ou devenue inutile est coupée : sinon les demandes sans réponse s'empileraient et bloqueraient le navigateur
    queryFn: ({ signal }) => limited(signal, (stop) => api.get<T>(path, params, stop)),
    enabled,
    refetchInterval: every ? every * 1000 : false,
  });

/** Action : affiche le résultat, puis rafraîchit les données affichées. */
export function useAction() {
  const client = useQueryClient();
  const { message } = App.useApp();
  const mutation = useMutation({
    mutationFn: ({ work }: { work: () => Promise<unknown>; success?: string }) => work(),
    onSuccess: (_result, { success }) => {
      if (success) void message.success(success);
      void client.invalidateQueries();
    },
    onError: (error) => void message.error(errorText(error), 6),
  });
  /** Renvoie `true` si l'action a réussi. */
  const run = (work: () => Promise<unknown>, success?: string): Promise<boolean> =>
    mutation.mutateAsync({ work, success }).then(
      () => true,
      () => false,
    );
  return { run, pending: mutation.isPending };
}

type FormEntry = Blob | string | number | boolean | null | undefined;
/** Formulaire avec fichier : un champ vide est envoyé vide (= effacé). */
export function toForm(values: Record<string, FormEntry>): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue;
    form.append(key, value instanceof Blob ? value : value === null ? '' : String(value));
  }
  return form;
}

/** Champs texte laissés vides : `null` pour l'API. */
export const emptyToNull = <T extends object>(values: T): T =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value === '' ? null : value])) as T;
