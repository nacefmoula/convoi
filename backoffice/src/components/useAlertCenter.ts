import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { App } from 'antd';
import { api, errorText, useApi } from '../api';
import type { Alert, Page } from '../types';

/**
 * Centre de notifications : une seule source de vérité pour la cloche, le volet et le menu.
 * Deux lectures de l'API (la liste, et le total des non lues), que chaque action met à jour tout de suite
 * (mise à jour optimiste), puis relit pour confirmer. L'état « lu » et « supprimé » est propre à l'utilisateur.
 */
const LIST = { center: true, pageSize: 200 };
const UNREAD = { unread: true, pageSize: 1 };
const ROOT: QueryKey = ['/alerts'];

type Snapshot = [QueryKey, Page<Alert> | undefined][];

/** Même règle que l'API : un SOS non clos ne se supprime pas (la liste ne contient que des alertes non closes). */
export const canDelete = (alert: Alert) => alert.type !== 'SOS';

export function useAlertCenter(enabled = true) {
  const client = useQueryClient();
  const { message } = App.useApp();
  const list = useApi<Page<Alert>>('/alerts', { params: LIST, enabled, every: 20 });
  const unread = useApi<Page<Alert>>('/alerts', { params: UNREAD, enabled, every: 20 });

  /** Applique tout de suite le changement aux deux lectures ; renvoie leur état d'avant, pour revenir en arrière. */
  const apply = async (change: (items: Alert[]) => Alert[]): Promise<Snapshot> => {
    await client.cancelQueries({ queryKey: ROOT });
    const before = client.getQueriesData<Page<Alert>>({ queryKey: ROOT });
    const listKey = ['/alerts', LIST];
    const current = client.getQueryData<Page<Alert>>(listKey);
    if (current) {
      const items = change(current.items);
      const gone = (alert: Alert) => !items.some((i) => i.id === alert.id) || !!items.find((i) => i.id === alert.id)?.readAt;
      const fewer = current.items.filter((a) => !a.readAt && gone(a)).length;
      client.setQueryData<Page<Alert>>(listKey, { ...current, items, total: items.length });
      client.setQueryData<Page<Alert>>(['/alerts', UNREAD], (old) => old && { ...old, total: Math.max(0, old.total - fewer) });
    }
    return before;
  };

  const action = useMutation({
    mutationFn: ({ work }: { work: () => Promise<unknown>; change: (items: Alert[]) => Alert[]; success?: (result: unknown) => string | undefined }) => work(),
    onMutate: ({ change }) => apply(change),
    onSuccess: (result, { success }) => {
      const text = success?.(result);
      if (text) void message.success(text);
    },
    onError: (error, _vars, before) => {
      for (const [key, data] of before ?? []) client.setQueryData(key, data);
      void message.error(errorText(error), 6);
    },
    // Dans tous les cas, on relit : le serveur a le dernier mot
    onSettled: () => void client.invalidateQueries({ queryKey: ROOT }),
  });

  const now = () => new Date().toISOString();
  const count = (result: unknown) => (result as { count: number }).count;
  const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

  return {
    list,
    /** Non lues, non masquées, pour le rôle connecté. */
    unreadCount: unread.data?.total,
    pending: action.isPending,
    markRead: (id: string) => action.mutate({ work: () => api.post(`/alerts/${id}/read`), change: (items) => items.map((a) => (a.id === id && !a.readAt ? { ...a, readAt: now() } : a)) }),
    markAllRead: () =>
      action.mutate({
        work: () => api.post('/alerts/read-all'),
        change: (items) => items.map((a) => (a.readAt ? a : { ...a, readAt: now() })),
        success: (r) => (count(r) ? `${plural(count(r), 'alerte marquée', 'alertes marquées')} comme lue${count(r) > 1 ? 's' : ''}` : undefined),
      }),
    remove: (id: string) => action.mutate({ work: () => api.delete(`/alerts/${id}`), change: (items) => items.filter((a) => a.id !== id), success: () => 'Alerte supprimée de votre liste' }),
    removeRead: () =>
      action.mutate({
        work: () => api.delete('/alerts?read=true'),
        change: (items) => items.filter((a) => !a.readAt || !canDelete(a)),
        success: () => 'Alertes lues supprimées de votre liste',
      }),
  };
}
