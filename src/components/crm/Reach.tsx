'use client';
import { Mail, MessageCircle, Phone } from 'lucide-react';
import OutreachLink from '@/components/OutreachLink';

/** Call, email and WhatsApp for one person. Through OutreachLink: the server is asked before anything opens, so a protected contact cannot be reached by accident. */
export default function Reach({ phone, email, name, icons }: { phone: string | null; email?: string | null; name?: string; /** Icons only, for a table row. */ icons?: boolean }) {
  const size = icons ? 15 : 18, cls = icons ? 'acq-btn acq-btn-sm' : 'acq-btn', text = (l: string) => (icons ? <span className="sr-only">{l} {name}</span> : l);
  return (
    <>
      {phone && <OutreachLink sameTab className={cls} title="Call" url={`tel:${phone.replace(/[^\d+]/g, '')}`} target={{ phone }}><Phone size={size} aria-hidden="true" />{text('Call')}</OutreachLink>}
      {email && <OutreachLink sameTab className={cls} title="Email" url={`mailto:${email}`} target={{ email }}><Mail size={size} aria-hidden="true" />{text('Email')}</OutreachLink>}
      {/* wa.me needs the country code, so it is only offered for numbers saved with one. */}
      {phone?.startsWith('+') && <OutreachLink className={cls} title="WhatsApp" url={`https://wa.me/${phone.replace(/\D/g, '')}`} target={{ phone }}><MessageCircle size={size} aria-hidden="true" />{text('WhatsApp')}</OutreachLink>}
    </>
  );
}
