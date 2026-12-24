import { CircleCheck, CircleX, ClipboardCheck, Container, TriangleAlert, Truck } from 'lucide-react';
import { Descriptions, Flex, Image, Typography } from 'antd';
import { useState, type ReactNode } from 'react';
import type { Params } from '../api';
import { dateTime, driverName, integer } from '../format';
import { INSPECTION_TYPE, PHOTO_POSITION } from '../labels';
import { RED, GREEN } from '../tokens';
import type { Inspection } from '../types';
import { FileView } from './files';
import type { Filters } from './filters';
import { ObjectCell, PagedTable, rowLink, SidePanel, StatusTag, twoColumns } from './ui';

const ORDER = Object.keys(PHOTO_POSITION);

/** États des lieux, avec le détail et les photos au clic. */
export function InspectionTable({ params, filters, toolbar }: { params?: Params; filters?: Filters<object>; toolbar?: ReactNode }) {
  const [opened, setOpened] = useState<Inspection | null>(null);
  const damage = (i: Inspection) => (i.hasDamage ? <StatusTag tone="gold" icon={TriangleAlert}>Dégât signalé</StatusTag> : <StatusTag tone="green">Aucun dégât</StatusTag>);
  return (
    <>
      <PagedTable<Inspection>
        path="/inspections"
        params={params}
        filters={filters}
        toolbar={toolbar}
        emptyIcon={ClipboardCheck}
        empty="Aucun état des lieux. Ils arrivent de l'application des conducteurs, au changement de camion."
        onRow={rowLink(setOpened)}
        columns={[
          { title: 'Véhicule', render: (_, i) => <ObjectCell icon={i.truck ? Truck : Container} title={(i.truck ?? i.trailer)?.code} detail={`${INSPECTION_TYPE[i.type]}, ${dateTime(i.createdAt)}`} /> },
          { title: 'Conducteur', render: (_, i) => driverName(i.driver) },
          { title: 'Kilométrage', align: 'right', render: (_, i) => (i.mileageKm == null ? '-' : `${integer(i.mileageKm)} km`) },
          { title: 'État', render: (_, i) => damage(i) },
          { title: 'Photos', align: 'right', render: (_, i) => i.photos.length },
        ]}
      />
      <SidePanel title={opened && `État des lieux ${(opened.truck ?? opened.trailer)?.code} - ${dateTime(opened.createdAt)}`} size={760} open={!!opened} onClose={() => setOpened(null)}>
        {opened && (
          <>
            <Descriptions size="small" bordered column={twoColumns('sm')}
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
                {item.ok ? <CircleCheck style={{ color: GREEN }} /> : <CircleX style={{ color: RED }} />} {item.label}{!item.ok && ' : non conforme'}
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
      </SidePanel>
    </>
  );
}
