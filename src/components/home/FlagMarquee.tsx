'use client';

/** A mix from every continent, so no one region looks like the whole audience. */
const CODES = (
  'US GB NG CA IN DE BR ZA AE AU FR KE JP MX GH ES SG IT EG AR NL SA CN PH SE TZ CO KR PL MA ' +
  'CH UG PK TR ID RW IE NZ MY CL BE SN PT TH CM NO PE QA DK VN'
).split(' ');

const flagOf = (code: string) => String.fromCodePoint(...Array.from(code, (c) => c.charCodeAt(0) + 127397));

/**
 * An endlessly scrolling row of flags. It pauses under the pointer or keyboard focus so a flag can be
 * picked; reduced-motion visitors get a still row they scroll themselves.
 */
export default function FlagMarquee({ selected, onSelect }: { selected: string; onSelect: (code: string) => void }) {
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  // The list is drawn twice so the loop has no gap; the second copy is for the eye only.
  const row = (copy: boolean) => (
    <div className={`flag-row${copy ? ' flag-copy' : ''}`} aria-hidden={copy || undefined}>
      {CODES.map((code) => (
        <button key={code} type="button" tabIndex={copy ? -1 : undefined} title={names.of(code)} aria-label={names.of(code)} aria-pressed={selected === code} onClick={() => onSelect(code)} className="flag-btn">
          {flagOf(code)}
        </button>
      ))}
    </div>
  );
  return (
    <div className="flag-marquee">
      <div className="flag-track">{row(false)}{row(true)}</div>
    </div>
  );
}
