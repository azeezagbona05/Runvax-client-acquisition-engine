export interface Terms { customer: string; customers: string; appointment: string; appointments: string }
const T = (customer: string, appointment: string): Terms => ({ customer, customers: customer + 's', appointment, appointments: appointment + 's' });
export const BUSINESS_TYPES: Record<string, { label: string; terms: Terms }> = {
  general: { label: 'General business', terms: T('Customer', 'Appointment') },
  healthcare: { label: 'Clinic or healthcare', terms: T('Patient', 'Appointment') },
  beauty: { label: 'Salon, spa or fitness', terms: T('Client', 'Booking') },
  hospitality: { label: 'Hotel, restaurant or venue', terms: T('Guest', 'Reservation') },
  real_estate: { label: 'Real estate', terms: T('Buyer', 'Viewing') },
  professional: { label: 'Professional services', terms: T('Client', 'Consultation') },
  education: { label: 'School or training', terms: T('Student', 'Session') },
};
export const isBusinessType = (v: unknown): v is string => typeof v === 'string' && v in BUSINESS_TYPES;
export function termsFor(businessType: string | null | undefined, override?: unknown): Terms {
  const base = BUSINESS_TYPES[businessType ?? 'general']?.terms ?? BUSINESS_TYPES.general.terms;
  const o = (override && typeof override === 'object' ? override : {}) as Partial<Terms>;
  const pick = (v: unknown, d: string) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 30) : d);
  return { customer: pick(o.customer, base.customer), customers: pick(o.customers, base.customers), appointment: pick(o.appointment, base.appointment), appointments: pick(o.appointments, base.appointments) };
}
