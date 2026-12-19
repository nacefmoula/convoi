import {
  App, Button, Card, Checkbox, DatePicker, Dropdown, Flex, Form, Modal, Popover, Result, Skeleton, Space, Table, Tooltip, Upload,
  type MenuProps, type TableProps,
} from 'antd';
import type { UseQueryResult } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useState, type ComponentProps, type KeyboardEvent, type ReactNode } from 'react';
import { Check, CircleCheck, CircleDot, Clock, Columns3, Ellipsis, FileX, Minus, Rows3, Rows4, SearchX, Siren, TriangleAlert, Upload as UploadIcon, type LucideIcon } from 'lucide-react';
import { useApi, type Params } from '../api';
import type { Labels } from '../labels';
import { TONES, type Tone } from '../tokens';
import { ClearFilters, type Filters } from './filters';
import { GuideButton, PageGuide } from './PageGuide';
import type { DocumentState, Page } from '../types';

/**
 * Titre de page, sous-titre d'une ligne, actions à droite : d'abord « … » (`menu` : actions secondaires, supprimer, terminer),
 * puis les actions courantes, l'action principale toujours en dernier, tout à droite. L'aide de la page (`guide.ts`) s'ajoute toute seule.
 */
export const PageHeader = ({ title, subtitle, tags, menu, children }: { title: ReactNode; subtitle?: ReactNode; tags?: ReactNode; menu?: MenuProps['items']; children?: ReactNode }) => (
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
        <Dropdown trigger={['click']} menu={{ items: menu }}>
          <Button icon={<Ellipsis />} aria-label="Autres actions" />
        </Dropdown>
      )}
      {children}
    </div>
    <PageGuide />
  </header>
);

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

/** Attente et erreurs d'une lecture, puis le contenu. */
export function Loaded<T>({ query, children }: { query: UseQueryResult<T>; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.isError) {
    return <Result status="warning" title={query.error.message} extra={<Button onClick={() => void query.refetch()}>Réessayer</Button>} />;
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
      <Table<T>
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
      <Dropdown trigger={['click']} menu={{ items: menu }}>
        <Button size="small" type="text" icon={<Ellipsis />} aria-label="Autres actions" />
      </Dropdown>
    )}
  </Space>
);

interface FormModalProps<T> {
  title: string;
  open: boolean;
  onClose: () => void;
  initialValues?: object;
  onSubmit: (values: T) => Promise<boolean>;
  pending: boolean;
  okText?: string;
  width?: number;
  children: ReactNode;
}

/** Formulaire dans une fenêtre ; elle reste ouverte si l'API refuse. Chaque ouverture repart d'un formulaire neuf. */
export const FormModal = <T extends object>({ open, ...props }: FormModalProps<T>) => (open ? <OpenFormModal<T> {...props} /> : null);

function OpenFormModal<T extends object>({ title, onClose, initialValues, onSubmit, pending, okText = 'Enregistrer', width, children }: Omit<FormModalProps<T>, 'open'>) {
  const [form] = Form.useForm();
  return (
    <Modal title={title} open onCancel={onClose} onOk={() => form.submit()} okText={okText} confirmLoading={pending} width={width} mask={{ closable: false }}>
      <Form
        form={form}
        layout="vertical"
        validateTrigger="onBlur"
        initialValues={initialValues}
        onFinish={(values: T) => void onSubmit(values).then((ok) => ok && onClose())}
        style={{ marginTop: 16 }}
      >
        {children}
      </Form>
    </Modal>
  );
}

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
    format="DD/MM/YYYY HH:mm"
    style={{ width: '100%' }}
    value={value ? dayjs(value) : null}
    onChange={(date) => onChange?.(date ? date.second(0).millisecond(0).toISOString() : null)}
  />
);

/** Un fichier, envoyé avec le formulaire. */
export const FileInput = ({ value, onChange, accept = 'image/jpeg,image/png,image/webp,application/pdf' }: {
  value?: File;
  onChange?: (file?: File) => void;
  accept?: string;
}) => (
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
    <Button icon={<UploadIcon />}>Choisir un fichier</Button>
  </Upload>
);

/** Demande de confirmation avant une action. */
export function useConfirm() {
  const { modal } = App.useApp();
  return (title: string, content: ReactNode, onOk: () => Promise<unknown>, danger = false) =>
    void modal.confirm({ title, content, okText: 'Confirmer', okButtonProps: danger ? { className: 'btn-strong' } : undefined, onOk });
}

export const Section = ({ title, extra, children }: { title?: ReactNode; extra?: ReactNode; children: ReactNode }) => (
  <Card title={title} extra={extra} style={{ marginBottom: 16 }}>{children}</Card>
);
