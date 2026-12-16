import { useQuery } from '@tanstack/react-query';
import { App, Button, Empty, Flex, Image, Spin } from 'antd';
import { FilePdfOutlined, PaperClipOutlined } from '@ant-design/icons';
import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../api';

/** Adresse temporaire d'un fichier protégé : l'API exige le jeton, une simple URL ne suffit pas. */
function useFileUrl(id: string) {
  const { data: blob, error } = useQuery({
    queryKey: ['file', id],
    queryFn: () => api.blob(`/files/${id}`),
    staleTime: Infinity, // un fichier ne change jamais
  });
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) return;
    const created = URL.createObjectURL(blob);
    setUrl(created);
    return () => URL.revokeObjectURL(created);
  }, [blob]);
  return { url, type: blob?.type, error };
}

/** Photo ou page de PDF, agrandissable au clic. */
export function FileView({ id, width = 160, height = 120, alt }: { id: string; width?: number | string; height?: number; alt: string }) {
  const { url, type, error } = useFileUrl(id);
  if (error) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={error.message} />;
  if (!url) return <Flex justify="center" align="center" style={{ width, height }}><Spin /></Flex>;
  if (type === 'application/pdf') return <iframe src={url} title={alt} style={{ width, height, border: 0 }} />;
  return <Image src={url} alt={alt} width={width} height={height} style={{ objectFit: 'contain', background: '#f5f5f5' }} />;
}

/** Ouvre un fichier ou un PDF de l'API dans un nouvel onglet. */
export function useOpenFile() {
  const { message } = App.useApp();
  return async (path: string, before?: () => Promise<boolean>) => {
    // Ouvert tout de suite : après une attente, le navigateur le bloquerait
    const tab = window.open('', '_blank');
    if (!tab) return void message.error('Autorisez les fenêtres pour ce site dans votre navigateur');
    tab.document.title = 'Chargement…';
    try {
      if (before && !(await before())) return tab.close();
      const url = URL.createObjectURL(await api.blob(path));
      tab.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      tab.close();
      void message.error((error as Error).message);
    }
  };
}

export function CopyLink({ fileId, children = 'Voir' }: { fileId: string | null; children?: ReactNode }) {
  const open = useOpenFile();
  if (!fileId) return <>-</>;
  return (
    <Button type="link" size="small" icon={<PaperClipOutlined />} style={{ padding: 0 }}
      onClick={(event) => { event.stopPropagation(); void open(`/files/${fileId}`); }}>
      {children}
    </Button>
  );
}

export function PdfButton({ path, before }: { path: string; before?: () => Promise<boolean> }) {
  const open = useOpenFile();
  return <Button icon={<FilePdfOutlined />} onClick={() => void open(path, before)}>PDF</Button>;
}
