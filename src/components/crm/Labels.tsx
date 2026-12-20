'use client';
import { createContext, useContext, type ReactNode } from 'react';
import { useApi, SOURCE_LABEL, STATUS_LABEL } from './api';
import { Skeleton } from '@/components/acq/ui';
import type { Terms } from '@/lib/crm/metrics/terms';

const DEFAULTS = { status: { ...STATUS_LABEL }, source: { ...SOURCE_LABEL } };
const TermsContext = createContext<Terms>({ customer: 'Customer', customers: 'Customers', appointment: 'Appointment', appointments: 'Appointments' });
export const useTerms = () => useContext(TermsContext);

/** Applies the organization's own names for statuses and sources before any CRM screen draws them. */
export default function Labels({ children }: { children: ReactNode }) {
  const { data, error } = useApi<{ terms: Terms; labels: { status: Record<string, string>; source: Record<string, string> } }>('/api/crm-core/setup');
  if (!data && !error) return <Skeleton h={160} />;
  // Reassigned on every load, so switching organization never leaves the last one's words behind.
  Object.assign(STATUS_LABEL, DEFAULTS.status, data?.labels.status);
  Object.assign(SOURCE_LABEL, DEFAULTS.source, data?.labels.source);
  return data ? <TermsContext.Provider value={data.terms}>{children}</TermsContext.Provider> : <>{children}</>;
}
