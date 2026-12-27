import { Check, FileText, Search, Star } from 'lucide-react';
import type { PillarId } from './content';

/** Small drawn interfaces for the three pillars: illustrations with made-up names, not screenshots. */
export default function Vignette({ id }: { id: PillarId }) {
  if (id === 'acquire') return (
    <div className="mk-vig" aria-hidden>
      <p className="mk-vig-search"><Search size={14} /> Restaurants · Accra</p>
      {[['Palm Court Kitchen', '4.7', 'No website'], ['Harbour Grill', '4.5', 'No booking'], ['Cedar & Salt', '4.8', 'Saved']].map(([n, r, t]) => (
        <p key={n} className="mk-vig-row"><b>{n}</b><span><Star size={11} /> {r}</span><em data-ok={t === 'Saved'}>{t}</em></p>
      ))}
      <p className="mk-vig-foot"><Check size={13} /> 3 added to “Accra outreach”</p>
    </div>
  );
  if (id === 'convert') return (
    <div className="mk-vig" aria-hidden>
      <p className="mk-vig-msg">Are you open on Saturday?</p>
      <p className="mk-vig-msg" data-me>We are, 10am to 2pm. Shall I hold 11:00 for you?</p>
      <p className="mk-vig-msg">Yes please.</p>
      <p className="mk-vig-foot"><Check size={13} /> Booked · added to pipeline</p>
    </div>
  );
  return (
    <div className="mk-vig" aria-hidden>
      {[['Services page: add the areas you cover', 'To fix'], ['How to choose a removal company', 'Published'], ['What a house move costs', 'Approve'], ['Packing checklist for offices', 'Friday']].map(([t, s]) => (
        <p key={t} className="mk-vig-row"><b><FileText size={13} /> {t}</b><em data-ok={s === 'Published'}>{s}</em></p>
      ))}
      <p className="mk-vig-foot"><Check size={13} /> Sent to WordPress and RSS</p>
    </div>
  );
}
