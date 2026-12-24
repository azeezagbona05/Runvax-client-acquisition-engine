'use client';
import { useState, type ReactNode } from 'react';
import { SlidersHorizontal } from 'lucide-react';

/**
 * Phone helpers for CRM lists (the styles are in crm.css). On a computer both are invisible: the filters sit in one row
 * with the search box, and the table header has its own "select all".
 */

/** Search stays visible; on a phone the other filters fold away behind a button that says how many are in use. */
export function FilterBar({ search, active, children }: { search: ReactNode; active: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="crm-bar crm-filters">
      {search}
      <button type="button" className="acq-btn crm-filter-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <SlidersHorizontal size={16} aria-hidden="true" /> Filters{active ? ` (${active})` : ''}
      </button>
      <div className={`crm-filter-fields${open ? ' open' : ''}`}>{children}</div>
    </div>
  );
}

/** Phone cards have no table header, so selecting everything needs its own control. */
export function SelectAllOnPhone({ checked, onChange }: { checked: boolean; onChange: (all: boolean) => void }) {
  return <label className="crm-select-all"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> Select all</label>;
}
