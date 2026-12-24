'use client';
import { createContext, useContext, type ReactNode } from 'react';
import { LabelsReady, useApi, SOURCE_LABEL, STATUS_LABEL } from './api';
import { Skeleton } from '@/components/acq/ui';
import { useAppPathname } from '@/lib/useAppPathname';
import type { Terms } from '@/lib/crm/metrics/terms';

const DEFAULTS = { status: { ...STATUS_LABEL }, source: { ...SOURCE_LABEL } };
const DEFAULT_TERMS: Terms = { customer: 'Customer', customers: 'Customers', appointment: 'Appointment', appointments: 'Appointments' };
const TermsContext = createContext<Terms>(DEFAULT_TERMS);
export const useTerms = () => useContext(TermsContext);

/** Applies the organization's own names for statuses and sources before any CRM screen draws them. */
export default function Labels({ children }: { children: ReactNode }) {
  const { data, error } = useApi<{ terms: Terms; labels: { status: Record<string, string>; source: Record<string, string> } }>('/api/crm-core/setup');
  const ownLabels = ['/crm', '/crm/leads'].includes(useAppPathname()); // these screens are drawn with labels read on the server
  const ready = ownLabels || !!data || !!error;
  // Reassigned on every load, so switching organization never leaves the last one's words behind.
  Object.assign(STATUS_LABEL, DEFAULTS.status, data?.labels.status);
  Object.assign(SOURCE_LABEL, DEFAULTS.source, data?.labels.source);
  // The screen is mounted (hidden) straight away so its own request runs alongside this one instead of after it.
  return (
    <TermsContext.Provider value={data?.terms ?? DEFAULT_TERMS}>
      {!ready && <Skeleton h={160} />}
      <LabelsReady.Provider value={ready}><div style={{ display: ready ? 'contents' : 'none' }}>{children}</div></LabelsReady.Provider>
    </TermsContext.Provider>
  );
}
