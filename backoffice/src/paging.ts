/** Page à afficher quand la liste a raccourci : la dernière qui existe encore. Total pas encore connu : la page demandée. */
export const pageWithin = (page: number, pageSize: number, total?: number): number =>
  total === undefined ? page : Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
