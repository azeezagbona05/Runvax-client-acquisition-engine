import type { CSSProperties } from 'react';
export const card: CSSProperties = { border: '1px solid #e5e7eb', borderRadius: 12, padding: 16, background: '#fff', marginBottom: 16 };
export const btn: CSSProperties = { border: '1px solid #d1d5db', background: '#fff', borderRadius: 8, padding: '6px 12px', fontSize: 13, cursor: 'pointer', color: '#1f2937' };
export const primary: CSSProperties = { ...btn, background: '#7c3aed', borderColor: '#7c3aed', color: '#fff', fontWeight: 600 };
export const danger: CSSProperties = { ...btn, color: '#b91c1c' };
export const input: CSSProperties = { display: 'block', width: '100%', marginTop: 4, padding: '7px 10px', border: '1px solid #d1d5db', borderRadius: 8, fontSize: 13, background: '#fff', color: '#1f2937' };
export const note: CSSProperties = { fontSize: 13, color: '#4b5563', margin: '6px 0' };
export const alertBox = (tone: 'err' | 'info'): CSSProperties => ({ ...card, fontSize: 13, ...(tone === 'err' ? { borderColor: '#fecaca', background: '#fef2f2', color: '#991b1b' } : { borderColor: '#ddd6fe', background: '#f5f3ff', color: '#4c1d95' }) });
export const when = (s: string | null | undefined) => (s ? new Date(s).toLocaleString() : 'Never');
