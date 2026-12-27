'use client';
import { useState } from 'react';
import { useSchedConfig } from '@/components/crm/api';
import { Title } from '@/components/crm/parts';
import { NewAppointment } from '@/components/crm/Booking';
import { CalendarBoard } from '@/components/crm/CalendarBoard';

export default function Calendar() {
  const { data: cfg } = useSchedConfig(); const tz = cfg?.settings.timezone ?? 'UTC';
  const [adding, setAdding] = useState(false); const [version, setVersion] = useState(0);
  return (
    <>
      <Title title="Calendar" sub="Every booked time at a glance. Requests without a time are in the appointment list." right={<button className="acq-btn acq-btn-primary" onClick={() => setAdding((v) => !v)}>New appointment</button>} />
      {adding && <NewAppointment tz={tz} done={() => { setAdding(false); setVersion((v) => v + 1); }} />}
      <CalendarBoard version={version} />
    </>
  );
}
