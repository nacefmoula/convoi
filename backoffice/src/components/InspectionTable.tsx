import { CheckCircleFilled, CloseCircleFilled } from '@ant-design/icons';
import { Descriptions, Drawer, Flex, Image, Typography } from 'antd';
import { useState } from 'react';
import type { Params } from '../api';
import { dateTime, driverName, integer } from '../format';
import { GREEN, INSPECTION_TYPE, PHOTO_POSITION, RED } from '../labels';
import type { Inspection } from '../types';
import { FileView } from './files';
import { PagedTable, rowLink, StatusTag } from './ui';

const ORDER = Object.keys(PHOTO_POSITION);

/** États des lieux, avec le détail et les photos au clic. */
export function InspectionTable({ params }: { params?: Params }) {
  const [opened, setOpened] = useState<Inspection | null>(null);
  const damage = (i: Inspection) => (i.hasDamage ? <StatusTag color={RED}>Dégât signalé</StatusTag> : <StatusTag color={GREEN}>Aucun dégât</StatusTag>);
  return (
    <>
      <PagedTable<Inspection>
        path="/inspections"
        params={params}
        empty="Aucun état des lieux pour le moment : ils arrivent de l'application mobile"
        onRow={rowLink(setOpened)}
        columns={[
          { title: 'Date', dataIndex: 'createdAt', render: dateTime },
          { title: 'Type', dataIndex: 'type', render: (v: string) => INSPECTION_TYPE[v] },
          { title: 'Véhicule', render: (_, i) => (i.truck ?? i.trailer)?.code },
          { title: 'Conducteur', render: (_, i) => driverName(i.driver) },
          { title: 'Kilométrage', align: 'right', render: (_, i) => (i.mileageKm == null ? '-' : `${integer(i.mileageKm)} km`) },
          { title: 'État', render: (_, i) => damage(i) },
          { title: 'Photos', align: 'right', render: (_, i) => i.photos.length },
        ]}
      />
      <Drawer title={opened && `État des lieux ${(opened.truck ?? opened.trailer)?.code} - ${dateTime(opened.createdAt)}`} size={760} open={!!opened} onClose={() => setOpened(null)}>
        {opened && (
          <>
            <Descriptions size="small" bordered column={2}
              items={[
                { label: 'Conducteur', children: driverName(opened.driver) },
                { label: 'Type', children: INSPECTION_TYPE[opened.type] },
                ...(opened.mileageKm == null ? [] : [{ label: 'Kilométrage', children: `${integer(opened.mileageKm)} km` }]),
                ...(opened.fuelPercent == null ? [] : [{ label: 'Carburant', children: `${opened.fuelPercent} %` }]),
                ...(opened.adBluePercent == null ? [] : [{ label: 'AdBlue', children: `${opened.adBluePercent} %` }]),
                { label: 'État', children: damage(opened) },
                { label: 'Commentaire', children: opened.comment || '-' },
              ]}
            />
            <Typography.Title level={5}>Points de contrôle</Typography.Title>
            {opened.checklist.map((item) => (
              <div key={item.code}>
                {item.ok ? <CheckCircleFilled style={{ color: GREEN }} /> : <CloseCircleFilled style={{ color: RED }} />} {item.label}{!item.ok && ' : non conforme'}
              </div>
            ))}
            <Typography.Title level={5}>Photos</Typography.Title>
            <Image.PreviewGroup>
              <Flex gap="middle" wrap>
                {[...opened.photos].sort((a, b) => ORDER.indexOf(a.position) - ORDER.indexOf(b.position)).map((photo) => (
                  <div key={photo.id}>
                    <FileView id={photo.fileId} width={210} height={150} alt={PHOTO_POSITION[photo.position]} />
                    <div style={{ textAlign: 'center' }}>{PHOTO_POSITION[photo.position]}</div>
                  </div>
                ))}
              </Flex>
            </Image.PreviewGroup>
            {opened.signatureId && (
              <>
                <Typography.Title level={5}>Signature{opened.signedAt && ` du ${dateTime(opened.signedAt)}`}</Typography.Title>
                <FileView id={opened.signatureId} width={260} height={120} alt="Signature du conducteur" />
              </>
            )}
          </>
        )}
      </Drawer>
    </>
  );
}
