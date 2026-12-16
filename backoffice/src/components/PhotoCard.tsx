import { Button, Card, Empty, Upload } from 'antd';
import { api, toForm, useAction } from '../api';
import { FileView } from './files';

/** Photo principale d'une fiche, remplaçable. */
export default function PhotoCard({ photoId, path, canEdit, alt }: { photoId: string | null; path: string; canEdit: boolean; alt: string }) {
  const { run, pending } = useAction();
  return (
    <Card size="small" style={{ width: 260, textAlign: 'center' }}>
      {photoId ? <FileView id={photoId} width={230} height={180} alt={alt} /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Aucune photo" />}
      {canEdit && (
        <Upload accept="image/jpeg,image/png,image/webp" showUploadList={false}
          beforeUpload={(file) => {
            void run(() => api.post(path, toForm({ file })), 'Photo enregistrée');
            return false;
          }}>
          <Button size="small" loading={pending} style={{ marginTop: 12 }}>{photoId ? 'Changer la photo' : 'Ajouter une photo'}</Button>
        </Upload>
      )}
    </Card>
  );
}
