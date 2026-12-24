import {
  App, Button, Card, Checkbox, DatePicker, Flex, Form, Popover, Result, Skeleton, Space, Table, Tabs, Tooltip, Upload,
  type FormInstance, type MenuProps, type ModalFuncProps, type TableProps, type TabsProps, type TabsRef,
} from 'antd';
import type { UseQueryResult } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useEffect, useRef, useState, type AriaAttributes, type ComponentProps, type ComponentRef, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { Check, CircleCheck, CircleDot, Clock, Columns3, Ellipsis, FileX, Minus, Rows3, Rows4, SearchX, Siren, TriangleAlert, Upload as UploadIcon, type LucideIcon } from 'lucide-react';
import { errorText, useApi, type Params } from '../api';
import { rememberFocus } from '../focus';
import type { Labels } from '../labels';
import { pageWithin } from '../paging';
import { useOnce } from '../sending';
import { FIRST_ERROR } from '../theme';
import { TONES, type Tone } from '../tokens';
import { ClearFilters, type Filters } from './filters';
import { GuideButton, PageGuide } from './PageGuide';
import { ActionMenu, Dialog, OWN_FOCUS } from './windows';
import type { DocumentState, Page } from '../types';

export { Dialog, SidePanel } from './windows';

/** Titre de l'onglet du navigateur : le même que celui de la page, pour la retrouver parmi les onglets et dans l'historique. */
export function usePageTitle(title: string) {
  useEffect(() => {
    document.title = `${title} - Convoi`;
    return () => {
      document.title = 'Convoi - Back-office';
    };
  }, [title]);
}

/**
 * Titre de page, sous-titre d'une ligne, actions à droite : d'abord « … » (`menu` : actions secondaires, supprimer, terminer),
 * puis les actions courantes, l'action principale toujours en dernier, tout à droite. L'aide de la page (`guide.ts`) s'ajoute toute seule.
 */
export function PageHeader({ title, subtitle, tags, menu, children }: { title: string; subtitle?: ReactNode; tags?: ReactNode; menu?: MenuProps['items']; children?: ReactNode }) {
  usePageTitle(title);
  return (
    <header className="page-header">
      <div>
        <div className="page-heading">
          <h1>{title}</h1>
          {tags && <div>{tags}</div>}
          <GuideButton />
        </div>
        {subtitle && <div className="page-subtitle">{subtitle}</div>}
      </div>
      <div className="page-actions">
        {menu && menu.length > 0 && (
          <ActionMenu items={menu}>
            <Button icon={<Ellipsis />} aria-label="Autres actions" />
          </ActionMenu>
        )}
        {children}
      </div>
      <PageGuide />
    </header>
  );
}

/** Page entière remplacée par un message : adresse inconnue, page interdite, élément introuvable. */
export function PageMessage({ title, status = 'info', children }: { title: string; status?: 'info' | 'warning'; children: ReactNode }) {
  usePageTitle(title);
  return <Result status={status} title={<h1 className="page-message">{title}</h1>} extra={children} />;
}

/** Rien à afficher : une icône, une phrase, et l'action utile s'il y en a une. */
export const EmptyState = ({ icon: Icon = CircleCheck, text, children }: { icon?: LucideIcon; text: ReactNode; children?: ReactNode }) => (
  <div className="empty-state">
    <span><Icon aria-hidden /></span>
    <p>{text}</p>
    {children}
  </div>
);

/** Filtre rapide en pastilles : un choix à la fois. */
export const Chips = <V extends string>({ value, options, onChange, label = 'Filtrer' }: {
  value: V;
  options: { value: V; label: ReactNode }[];
  onChange: (value: V) => void;
  label?: string;
}) => (
  <div className="chips" role="group" aria-label={label}>
    {options.map((option) => (
      <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)}>{option.label}</button>
    ))}
  </div>
);

const TONE_ICON: Record<Tone, LucideIcon> = { blue: CircleDot, blueLight: CircleDot, gold: Clock, red: TriangleAlert, green: Check, neutral: Minus, sos: Siren };

/** Étiquette de statut, la seule du back-office : une valeur avec son dictionnaire, ou une famille de couleur et un texte. */
export function StatusTag({ labels, value = '', tone = labels?.[value]?.tone ?? 'neutral', icon: Icon = labels?.[value]?.icon ?? TONE_ICON[tone], style, children, ...rest }: {
  labels?: Labels;
  value?: string;
  tone?: Tone;
  icon?: LucideIcon;
} & ComponentProps<'span'>) { // le reste (souris, ref) sert aux info-bulles
  return (
    <span {...rest} className={`status-tag tone-${tone}`} style={{ ...TONES[tone], ...style }}>
      <Icon aria-hidden />{children ?? labels?.[value]?.text ?? value}
    </span>
  );
}

/** Échéance en jours : J-12, aujourd'hui, expiré. */
export const dueText = (daysLeft: number) => (daysLeft < 0 ? 'Expiré' : daysLeft === 0 ? "Aujourd'hui" : `J-${daysLeft}`);

/** État d'un document : Valide, J-12, Expiré. */
export function DocumentTag({ status, daysLeft }: { status: DocumentState | null; daysLeft?: number | null }) {
  if (!status) return <StatusTag icon={FileX}>Aucun document</StatusTag>;
  if (status === 'EXPIRED') return <StatusTag tone="red">Expiré</StatusTag>;
  if (status === 'EXPIRING') return <StatusTag tone="gold">{daysLeft == null ? 'À renouveler' : dueText(daysLeft)}</StatusTag>;
  if (status === 'VALID') return <StatusTag tone="green">Valide</StatusTag>;
  return <StatusTag>Sans échéance</StatusTag>;
}

/** Icône dans un rond teinté. */
export const IconBadge = ({ tone, label, small, children }: { tone: Tone; label?: string; small?: boolean; children: ReactNode }) => (
  <span className={`icon-badge tone-${tone}${small ? ' icon-badge-small' : ''}`} style={TONES[tone]} title={label} role={label && 'img'} aria-label={label}>
    {children}
  </span>
);

/** Attente et erreurs d'une lecture, puis le contenu. `page` : la lecture porte toute la page (fiche), l'erreur en devient le titre. */
export function Loaded<T>({ query, page, children }: { query: UseQueryResult<T>; page?: boolean; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.isError) {
    const text = errorText(query.error);
    const retry = <Button onClick={() => void query.refetch()}>Réessayer</Button>;
    return page
      ? <PageMessage status="warning" title={text}>{retry}</PageMessage>
      : <Result status="warning" title={text} extra={retry} />;
  }
  return <Skeleton active paragraph={{ rows: 6 }} />;
}

interface ListProps {
  /** Phrase affichée quand la liste est vide. */
  empty?: string;
  emptyIcon?: LucideIcon;
  /** Action proposée quand la liste est vide. */
  emptyAction?: ReactNode;
  /** Filtres de la page : ajoute la barre d'outils (filtres, colonnes, densité). */
  filters?: Filters<object>;
  toolbar?: ReactNode;
}

/** Tableau d'une route paginée de l'API. */
export function PagedTable<T extends { id: string }>({ path, params, every, ...table }: {
  path: string;
  params?: Params;
  every?: number;
} & ListProps & Omit<TableProps<T>, 'dataSource' | 'rowKey' | 'pagination' | 'loading'>) {
  const filters = JSON.stringify(params ?? {});
  const [position, setPosition] = useState({ filters, page: 1, pageSize: 20 });
  // Un filtre qui change ramène à la première page
  const page = position.filters === filters ? position.page : 1;
  const query = useApi<Page<T>>(path, { params: { ...params, page, pageSize: position.pageSize }, every });
  // La dernière page s'est vidée (élément supprimé ou traité) : on revient à la dernière qui existe
  const kept = pageWithin(page, position.pageSize, query.data?.total);
  if (kept !== page) setPosition({ ...position, page: kept });
  return (
    <DataTable<T>
      {...table}
      query={query}
      items={query.data?.items}
      pagination={{
        current: page,
        pageSize: position.pageSize,
        total: query.data?.total,
        showSizeChanger: true,
        hideOnSinglePage: (query.data?.total ?? 0) <= 10,
        showTotal: (total) => `${total} au total`,
        onChange: (next, pageSize) => setPosition({ filters, page: next, pageSize }),
      }}
    />
  );
}

const DENSITY = 'convoi.densite';
/** Lignes grises affichées pendant le premier chargement. */
const SKELETON = Array.from({ length: 6 }, (_, i) => ({ id: `attente-${i}` }));

export function DataTable<T extends { id: string }>({ query, items, empty = 'Aucun élément.', emptyIcon, emptyAction, filters, toolbar, loading, columns = [], onRow, rowSelection, ...table }: {
  /** Absente si les lignes sont déjà chargées. */
  query?: UseQueryResult<unknown>;
  items?: T[];
} & ListProps & Omit<TableProps<T>, 'dataSource' | 'rowKey'>) {
  const [compact, setCompact] = useState(localStorage.getItem(DENSITY) === 'compact');
  const [hidden, setHidden] = useState<string[]>([]);
  if (query?.isError && !items) return <Loaded query={query}>{() => null}</Loaded>;

  const waiting = query ? query.isPending : !!loading;
  // La première colonne dit de quoi parle la ligne : elle ne se masque pas
  const optional = columns.slice(1).flatMap(({ title }) => (typeof title === 'string' && title ? [title] : []));
  const shown = columns.filter(({ title }) => !hidden.includes(title as string));
  const toggleDensity = () => {
    localStorage.setItem(DENSITY, compact ? 'confortable' : 'compact');
    setCompact(!compact);
  };
  return (
    <>
      {filters && (
        <div className="table-tools">
          {toolbar}
          <ClearFilters filters={filters} />
          <span style={{ marginLeft: 'auto' }} />
          <Popover trigger="click" placement="bottomRight" title="Colonnes affichées" content={(
            <Checkbox.Group style={{ display: 'grid', gap: 8 }} options={optional} value={optional.filter((title) => !hidden.includes(title))}
              onChange={(kept) => setHidden(optional.filter((title) => !kept.includes(title)))} />
          )}>
            <Button type="text" icon={<Columns3 />} aria-label="Choisir les colonnes" />
          </Popover>
          <Tooltip title={compact ? 'Lignes confortables' : 'Lignes compactes'}>
            <Button type="text" icon={compact ? <Rows3 /> : <Rows4 />} aria-label={compact ? 'Lignes confortables' : 'Lignes compactes'} onClick={toggleDensity} />
          </Tooltip>
        </div>
      )}
      <ScrollTable<T>
        rowKey="id"
        size="middle"
        className={compact ? 'table-compact' : undefined}
        scroll={{ x: 'max-content' }}
        sticky={filters && { getContainer: () => document.querySelector('main') ?? document.body }}
        pagination={false}
        {...table}
        {...(waiting
          ? { dataSource: SKELETON as T[], columns: shown.map(({ title, align }, i) => ({ title, align, render: () => <Skeleton.Input active size="small" style={{ width: i ? 90 : 200 }} /> })) }
          : { dataSource: items, columns: shown, onRow, rowSelection })}
        locale={{
          emptyText: filters?.active
            ? <EmptyState icon={SearchX} text="Aucun résultat avec ces filtres."><Button onClick={filters.clear}>Effacer les filtres</Button></EmptyState>
            : <EmptyState icon={emptyIcon} text={empty}>{emptyAction}</EmptyState>,
        }}
      />
    </>
  );
}

/** Cadre plus petit que son contenu : il reçoit le focus, pour défiler aux flèches du clavier. Renvoie de quoi arrêter la surveillance. */
function scrollByKeys(frame: HTMLElement, label: string) {
  const check = () => {
    const cut = frame.scrollWidth > frame.clientWidth || frame.scrollHeight > frame.clientHeight;
    for (const [name, value] of [['tabindex', '0'], ['role', 'region'], ['aria-label', label]]) {
      if (cut) frame.setAttribute(name, value);
      else frame.removeAttribute(name);
    }
  };
  check(); // dès l'affichage, sans attendre la première mesure
  const observer = new ResizeObserver(check);
  observer.observe(frame);
  if (frame.firstElementChild) observer.observe(frame.firstElementChild); // le contenu change de taille avec les données
  return () => observer.disconnect();
}

/** Tableau d'Ant Design, à faire défiler au clavier quand il est plus large que l'écran. */
export function ScrollTable<T extends object>(props: TableProps<T>) {
  const table = useRef<ComponentRef<typeof Table>>(null);
  useEffect(() => {
    const frame = table.current?.nativeElement.querySelector<HTMLElement>('.ant-table-body, .ant-table-content');
    return frame ? scrollByKeys(frame, 'Tableau, à faire défiler avec les flèches') : undefined;
  }, []);
  return <Table<T> ref={table} scroll={{ x: 'max-content' }} {...props} />;
}

/** Même chose pour un autre contenu (calendrier, liste de la carte) : un seul élément dedans. */
export function ScrollBox({ label, ...props }: { label: string } & ComponentProps<'div'>) {
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => scrollByKeys(frame.current!, label), [label]);
  return <div ref={frame} {...props} />;
}

/** Ligne de tableau qui s'ouvre au clic, ou avec Entrée au clavier. */
export const rowLink = <T,>(open: (record: T) => void) => (record: T) => ({
  className: 'clickable',
  tabIndex: 0,
  onClick: () => open(record),
  onKeyDown: (event: KeyboardEvent) => {
    if (event.key === 'Enter' && event.target === event.currentTarget) open(record);
  },
});

/** Première colonne d'une liste : icône (ou avatar), nom en gras, précision en gris dessous. */
export const ObjectCell = ({ icon: Icon, avatar, title, detail }: { icon?: LucideIcon; avatar?: ReactNode; title: ReactNode; detail?: ReactNode }) => (
  <Flex align="center" gap={12}>
    {avatar ?? (Icon && <IconBadge tone="neutral" small><Icon /></IconBadge>)}
    <div>
      <strong>{title}</strong>
      <div className="muted">{detail}</div>
    </div>
  </Flex>
);

/** Fin de ligne : une action visible, les autres dans « … ». Un clic ici n'ouvre pas la ligne. */
export const RowActions = ({ children, menu }: { children?: ReactNode; menu?: MenuProps['items'] }) => (
  <Space onClick={(event) => event.stopPropagation()}>
    {children}
    {menu && menu.length > 0 && (
      <ActionMenu items={menu}>
        <Button size="small" type="text" icon={<Ellipsis />} aria-label="Autres actions" />
      </ActionMenu>
    )}
  </Space>
);

/** Resserre la liste des onglets sur les onglets : Ant Design y met aussi son bouton « … », ce qu'un lecteur d'écran ne sait pas lire. */
const tablist = (tabs: TabsRef | null) => {
  const nav = tabs?.nativeElement?.querySelector('.ant-tabs-nav');
  nav?.removeAttribute('role');
  nav?.removeAttribute('aria-orientation');
  nav?.querySelector('.ant-tabs-nav-list')?.setAttribute('role', 'tablist');
};
/** Onglets d'une page ; ceux qui ne tiennent pas sont dans « … ». */
export const PageTabs = (props: TabsProps) => <Tabs {...props} ref={tablist} more={{ icon: <Ellipsis role="img" aria-label="Autres onglets" /> }} />;

interface FormModalProps<T> {
  title: string;
  open: boolean;
  onClose: () => void;
  initialValues?: object;
  /** `opened` : valeurs à l'ouverture. Une modification n'envoie que `changed(opened, values)` : ce qu'un collègue a changé entre-temps reste. */
  onSubmit: (values: T, opened: object) => Promise<boolean>;
  pending: boolean;
  okText?: string;
  width?: number;
  children: ReactNode;
}

/** Formulaire dans une fenêtre ; elle reste ouverte si l'API refuse. Chaque ouverture repart d'un formulaire neuf. */
export const FormModal = <T extends object>({ open, ...props }: FormModalProps<T>) => (open ? <OpenFormModal<T> {...props} /> : null);

function OpenFormModal<T extends object>({ title, onClose, initialValues, onSubmit, pending, okText = 'Enregistrer', width, children }: Omit<FormModalProps<T>, 'open'>) {
  const [form] = Form.useForm();
  const [opened] = useState(initialValues ?? {});
  const submit = useOnce(async (values: T) => {
    if (await onSubmit(values, opened)) onClose();
  });
  return (
    <Dialog title={title} open onCancel={onClose} onOk={() => form.submit()} okText={okText} confirmLoading={pending} width={width} mask={{ closable: false }}>
      <Form
        form={form}
        layout="vertical"
        validateTrigger="onBlur"
        initialValues={initialValues}
        onFinish={(values: T) => void submit(values)}
        style={{ marginTop: 16 }}
      >
        {children}
      </Form>
    </Dialog>
  );
}

/** Vérifie un formulaire dont le bouton « Enregistrer » est ailleurs dans la page. Incomplet : on va au premier champ à corriger, et le résultat est `null`. */
export const validated = <T,>(form: FormInstance<T>): Promise<T | null> =>
  form.validateFields().catch(({ errorFields }: { errorFields: { name: Parameters<typeof form.scrollToField>[0] }[] }) => {
    if (errorFields[0]) form.scrollToField(errorFields[0].name, FIRST_ERROR);
    return null;
  });

export const required = [{ required: true, message: 'Champ obligatoire' }];

interface DateProps {
  value?: string | null;
  onChange?: (value: string | null) => void;
  id?: string;
  disabled?: boolean;
  min?: string;
  max?: string;
}

/** Champ jour : AAAA-MM-JJ dans le formulaire. */
export const DayPicker = ({ value, onChange, min, max, ...rest }: DateProps) => (
  <DatePicker
    {...rest}
    format="DD/MM/YYYY"
    style={{ width: '100%' }}
    value={value ? dayjs(value) : null}
    minDate={min ? dayjs(min) : undefined}
    maxDate={max ? dayjs(max) : undefined}
    onChange={(date) => onChange?.(date ? date.format('YYYY-MM-DD') : null)}
  />
);

/** Champ date et heure : instant ISO dans le formulaire. */
export const InstantPicker = ({ value, onChange, ...rest }: DateProps) => (
  <DatePicker
    {...rest}
    showTime={{ format: 'HH:mm', minuteStep: 5 }}
    needConfirm={false} // une date tapée est gardée quand on passe au champ suivant
    format="DD/MM/YYYY HH:mm"
    style={{ width: '100%' }}
    value={value ? dayjs(value) : null}
    onChange={(date) => onChange?.(date ? date.second(0).millisecond(0).toISOString() : null)}
  />
);

/** Un fichier, envoyé avec le formulaire. */
export const FileInput = ({ value, onChange, accept = 'image/jpeg,image/png,image/webp,application/pdf', id, ref, ...rest }: {
  value?: File;
  onChange?: (file?: File) => void;
  accept?: string;
  id?: string;
  /** Posée par le formulaire : le bouton reçoit le focus quand le fichier manque. */
  ref?: Ref<HTMLButtonElement>;
} & AriaAttributes) => (
  <Upload
    accept={accept}
    maxCount={1}
    fileList={value ? [{ uid: '1', name: value.name }] : []}
    beforeUpload={(file) => {
      onChange?.(file);
      return false;
    }}
    onRemove={() => onChange?.(undefined)}
  >
    <Button {...rest} id={id} ref={ref} icon={<UploadIcon />}>Choisir un fichier</Button>
  </Upload>
);

/** Fenêtre courte : information, réussite ou question. Fermée, elle rend le focus à ce qui l'a ouverte, comme les autres (`windows.tsx`). */
export function useNotice() {
  const { modal } = App.useApp();
  return (kind: 'info' | 'success' | 'confirm', options: ModalFuncProps) => {
    const close = rememberFocus();
    return modal[kind]({ width: 480, ...options, focusable: { ...OWN_FOCUS, ...options.focusable }, afterClose: () => void close() });
  };
}

/** Demande de confirmation avant une action. */
export function useConfirm() {
  const notice = useNotice();
  return (title: string, content: ReactNode, onOk: () => Promise<unknown>, danger = false) =>
    void notice('confirm', { width: undefined, title, content, okText: 'Confirmer', okButtonProps: danger ? { className: 'btn-strong' } : undefined, onOk });
}

/** Fiche (`Descriptions`) sur deux colonnes à partir d'une largeur d'écran. Toutes les tailles sont dites : sinon Ant Design en met trois. */
export const twoColumns = (from: 'sm' | 'xl') => {
  const narrow = from === 'sm' ? 2 : 1;
  return { xs: 1, sm: narrow, md: narrow, lg: narrow, xl: 2, xxl: 2, xxxl: 2 };
};

export const Section = ({ title, extra, children }: { title?: ReactNode; extra?: ReactNode; children: ReactNode }) => (
  <Card title={title} extra={extra} style={{ marginBottom: 16 }}>{children}</Card>
);
