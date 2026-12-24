import { Button, Flex, Tooltip } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { Check, ChevronLeft, ChevronRight, Clock } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useApi } from '../api';
import { day, fullName } from '../format';
import { LEAVE_STATUS, LEAVE_TYPE } from '../labels';
import type { Driver, Leave, Page } from '../types';
import { Loaded, ScrollBox } from './ui';

const iso = (date: Dayjs) => date.format('YYYY-MM-DD');

/** Calendrier d'équipe : une ligne par conducteur, une colonne par jour du mois. */
export default function LeaveCalendar() {
  const [month, setMonth] = useState(() => dayjs().startOf('month'));
  const [, setSearch] = useSearchParams();
  const drivers = useApi<Page<Driver>>('/drivers', { params: { status: 'ACTIVE', pageSize: 200 } });
  const calendar = useApi<{ daysOff: string[]; items: Leave[] }>('/leaves/calendar', { params: { startDate: iso(month), endDate: iso(month.endOf('month')) } });
  const size = month.daysInMonth();
  const all = Array.from({ length: size }, (_, i) => month.add(i, 'day'));
  const off = new Set(calendar.data?.daysOff);
  const today = iso(dayjs());

  return (
    <>
      <Flex align="center" gap="small" wrap style={{ marginBottom: 12 }}>
        <Button icon={<ChevronLeft />} aria-label="Mois précédent" onClick={() => setMonth(month.subtract(1, 'month'))} />
        <strong className="calendar-month" aria-live="polite">{month.format('MMMM YYYY')}</strong>
        <Button icon={<ChevronRight />} aria-label="Mois suivant" onClick={() => setMonth(month.add(1, 'month'))} />
        <Button type="text" onClick={() => setMonth(dayjs().startOf('month'))}>Aujourd'hui</Button>
        <span className="calendar-key"><i className="leave leave-APPROVED"><Check aria-hidden /></i> Validé</span>
        <span className="calendar-key"><i className="leave leave-PENDING"><Clock aria-hidden /></i> En attente</span>
      </Flex>
      {/* Sans les congés, une grille vide ferait croire que personne n'est absent */}
      {calendar.isError && !calendar.data && <Loaded query={calendar}>{() => null}</Loaded>}
      <Loaded query={drivers}>
        {({ items }) => (
          <ScrollBox className="calendar-scroll" label="Calendrier, à faire défiler avec les flèches">
            <div className="calendar" style={{ gridTemplateColumns: `200px repeat(${size}, minmax(30px, 1fr))` }}>
              <span className="calendar-name" />
              {all.map((date) => (
                <span key={iso(date)} className={`calendar-day${off.has(iso(date)) ? ' calendar-off' : ''}${iso(date) === today ? ' calendar-today' : ''}`}>
                  {date.format('dd')[0]}<br />{date.date()}
                </span>
              ))}
              {items.map((driver, row) => [
                <span key={driver.id} className="calendar-name" style={{ gridRow: row + 2, gridColumn: 1 }}>{fullName(driver)}</span>,
                ...all.map((date, i) => <span key={`${driver.id}${i}`} className={off.has(iso(date)) ? 'calendar-cell calendar-off' : 'calendar-cell'} style={{ gridRow: row + 2, gridColumn: i + 2 }} />),
                ...(calendar.data?.items ?? []).filter((leave) => leave.driverId === driver.id).map((leave) => {
                  const from = Math.max(0, dayjs(leave.startDate.slice(0, 10)).diff(month, 'day'));
                  const to = Math.min(size - 1, dayjs(leave.endDate.slice(0, 10)).diff(month, 'day'));
                  const Icon = LEAVE_STATUS[leave.status].icon;
                  const label = `${LEAVE_TYPE[leave.type]}, ${LEAVE_STATUS[leave.status].text.toLowerCase()}, du ${day(leave.startDate)} au ${day(leave.endDate)}`;
                  return (
                    <Tooltip key={leave.id} title={label}>
                      <button type="button" className={`leave leave-${leave.status}`} style={{ gridRow: row + 2, gridColumn: `${from + 2} / ${to + 3}` }}
                        aria-label={`${fullName(driver)} : ${label}`} onClick={() => setSearch({ onglet: 'calendrier', demande: leave.id }, { replace: true })}>
                        <Icon aria-hidden />{to - from >= 2 && <span>{LEAVE_TYPE[leave.type]}</span>}
                      </button>
                    </Tooltip>
                  );
                }),
              ])}
            </div>
          </ScrollBox>
        )}
      </Loaded>
    </>
  );
}
