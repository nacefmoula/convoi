import { App, Button, Card, DatePicker, Empty, Flex, Form, Modal, Result, Spin, Table, Typography, Upload } from 'antd';
import type { TableProps } from 'antd';
import type { UseQueryResult } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { Check, CircleCheck, CircleDot, Clock, FileX, Minus, Siren, TriangleAlert, Upload as UploadIcon, type LucideIcon } from 'lucide-react';
import { useApi, type Params } from '../api';
import type { Labels } from '../labels';
import { TONES, type Tone } from '../tokens';
import type { DocumentState, Page } from '../types';

/** Titre de page, sous-titre d'une ligne, actions à droite. */
export const PageHeader = ({ title, subtitle, tags, children }: { title: ReactNode; subtitle?: ReactNode; tags?: ReactNode; children?: ReactNode }) => (
  <Flex justify="space-between" align="center" wrap gap="small" style={{ marginBottom: 16 }}>
    <div>
      <Flex align="center" gap="small" wrap>
        <Typography.Title level={3} style={{ margin: 0 }}>{title}</Typography.Title>
        {tags}
      </Flex>
      {subtitle && <div className="page-subtitle">{subtitle}</div>}
    </div>
    <Flex gap="small" wrap>{children}</Flex>
  </Flex>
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
    <span {...rest} className="status-tag" style={{ ...TONES[tone], ...style }}>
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
  <span className={small ? 'icon-badge icon-badge-small' : 'icon-badge'} style={TONES[tone]} title={label} role={label && 'img'} aria-label={label}>
    {children}
  </span>
);

/** Attente et erreurs d'une lecture, puis le contenu. */
export function Loaded<T>({ query, children }: { query: UseQueryResult<T>; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.isError) {
    return <Result status="warning" title={query.error.message} extra={<Button onClick={() => void query.refetch()}>Réessayer</Button>} />;
  }
  return <Flex justify="center" style={{ padding: 48 }}><Spin size="large" /></Flex>;
}

/** Tableau d'une route paginée de l'API. */
export function PagedTable<T extends { id: string }>({ path, params, every, empty, ...table }: {
  path: string;
  params?: Params;
  every?: number;
  empty?: string;
} & Omit<TableProps<T>, 'dataSource' | 'rowKey' | 'pagination' | 'loading'>) {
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
      empty={empty}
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

export function DataTable<T extends { id: string }>({ query, items, empty, loading, ...table }: {
  /** Absente si les lignes sont déjà chargées. */
  query?: UseQueryResult<unknown>;
  items?: T[];
  empty?: string;
} & Omit<TableProps<T>, 'dataSource' | 'rowKey'>) {
  if (query?.isError && !items) return <Loaded query={query}>{() => null}</Loaded>;
  return (
    <Table<T>
      rowKey="id"
      size="middle"
      scroll={{ x: 'max-content' }}
      pagination={false}
      {...table}
      dataSource={items}
      loading={query ? query.isPending : loading}
      locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={empty ?? 'Aucun élément'} /> }}
    />
  );
}

/** Ligne de tableau qui s'ouvre au clic. */
export const rowLink = <T,>(open: (record: T) => void) => (record: T) => ({ className: 'clickable', onClick: () => open(record) });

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
}

/** Champ jour : AAAA-MM-JJ dans le formulaire. */
export const DayPicker = ({ value, onChange, min, ...rest }: DateProps) => (
  <DatePicker
    {...rest}
    format="DD/MM/YYYY"
    style={{ width: '100%' }}
    value={value ? dayjs(value) : null}
    minDate={min ? dayjs(min) : undefined}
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
    void modal.confirm({ title, content, okText: 'Confirmer', okButtonProps: { danger }, onOk });
}

export const Section = ({ title, extra, children }: { title?: ReactNode; extra?: ReactNode; children: ReactNode }) => (
  <Card title={title} extra={extra} style={{ marginBottom: 16 }}>{children}</Card>
);
