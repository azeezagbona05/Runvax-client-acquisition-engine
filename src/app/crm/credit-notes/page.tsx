import { redirect } from 'next/navigation';

/** Credit notes are listed on their invoice and sale; there is no list of their own. */
export default function CreditNotes() { redirect('/crm/invoices'); }
