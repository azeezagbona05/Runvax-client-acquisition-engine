/** The plain rules behind the "RUNVAX Unveil" welcome: who sees it, how many particles, and how much has been cleared. No DOM. */

export const UNVEIL_EVENT = 'rvx:unveil';
/** Set once anyone has finished or skipped it in this browser: without it a plain cover hides the page while the session loads. */
export const UNVEIL_ANY_KEY = 'rvx_unveil_any';
/**
 * Runs while the page is still being read, before anything is painted: the server sends Home already drawn, so without
 * this it shows for a moment before the welcome's own code starts. The mark on <html> is what unveil.css covers.
 */
export const PRE_PAINT_SCRIPT = `try{var p=location.pathname;if((p==='/'||p==='/client-acquisition')&&!localStorage.getItem('${UNVEIL_ANY_KEY}'))document.documentElement.setAttribute('data-unveil-pending','')}catch(e){}`;
export const uncover = () => document.documentElement.removeAttribute('data-unveil-pending');

/** Remembered per person, in this browser, until the next visit to a sign-in page. */
export const unveilKey = (userId: string) => `rvx_unveil_v1:${userId}`;

export function hasSeenUnveil(userId: string): boolean {
  try { return !!localStorage.getItem(unveilKey(userId)); } catch { return true; } // storage blocked: never nag on every visit
}

export function markUnveilSeen(userId: string): void {
  try { localStorage.setItem(unveilKey(userId), '1'); localStorage.setItem(UNVEIL_ANY_KEY, '1'); } catch { /* shown again next time */ }
}

/** Called by the sign-in and sign-up pages, so every new login is welcomed again. */
export function forgetUnveil(): void {
  try {
    for (const k of Object.keys(localStorage)) if (k === UNVEIL_ANY_KEY || k.startsWith(unveilKey(''))) localStorage.removeItem(k);
  } catch { /* storage blocked: the welcome never shows there anyway */ }
}

/** "Welcome to RUNVAX" is for an account's first day; after that it is "Welcome back", however empty the workspace is. */
export const isNewAccount = (createdAt: Date, now = Date.now()) => now - createdAt.getTime() < 24 * 60 * 60 * 1000;

/** The line under the greeting, one every LINE_MS. Suggestions only: none of them claims something has happened. */
export const LINE_MS = 5000;
export const NEW_LINES = [
  'Let’s find your first customers.',
  'Create your first AI Employee.',
  'Your AI workforce starts here.',
  'Launch your first campaign.',
];
export const RETURNING_LINES = [
  'Your AI workforce is ready.',
  'Create your AI Employee.',
  'Check how your AI Employee is doing.',
  'See your latest customer conversations.',
  'Find your next customers.',
  'Start a new campaign.',
];

/** Replay from anywhere inside the app. */
export const replayUnveil = () => window.dispatchEvent(new Event(UNVEIL_EVENT));

/** Enough to read as a cloud of dust on the screen's size, fewer on phones and modest machines. */
export function particleCount(width: number, height: number, cores = 8, coarse = false): number {
  const byArea = Math.round((width * height) / 340);
  const scale = (cores <= 4 ? 0.65 : 1) * (coarse ? 0.75 : 1);
  return Math.round(Math.min(3800, Math.max(900, byArea)) * scale);
}

/** A device that should get the still version instead of the animation. */
export function isWeakDevice(nav: { hardwareConcurrency?: number; deviceMemory?: number; connection?: { saveData?: boolean } }): boolean {
  return !!nav.connection?.saveData || (nav.deviceMemory ?? 8) <= 2 || (nav.hardwareConcurrency ?? 8) <= 2;
}

export function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
}

/** Coarse map of what has been cleared. Cleared cells stay cleared: dust that drifts into one dies instead of refilling it. */
export class ClearGrid {
  readonly cols: number;
  readonly rows: number;
  private cells: Uint8Array;
  private done = 0;
  constructor(readonly width: number, readonly height: number, readonly cell = 28) {
    this.cols = Math.max(1, Math.ceil(width / cell));
    this.rows = Math.max(1, Math.ceil(height / cell));
    this.cells = new Uint8Array(this.cols * this.rows);
  }
  get fraction(): number { return this.done / this.cells.length; }
  isClear(x: number, y: number): boolean {
    const c = Math.floor(x / this.cell), r = Math.floor(y / this.cell);
    return c >= 0 && r >= 0 && c < this.cols && r < this.rows && this.cells[r * this.cols + c] === 1;
  }
  /** Mark every cell whose centre is within `radius` of the stroke from a to b. */
  clear(ax: number, ay: number, bx: number, by: number, radius: number): void {
    const s = this.cell;
    const c0 = Math.max(0, Math.floor((Math.min(ax, bx) - radius) / s)), c1 = Math.min(this.cols - 1, Math.floor((Math.max(ax, bx) + radius) / s));
    const r0 = Math.max(0, Math.floor((Math.min(ay, by) - radius) / s)), r1 = Math.min(this.rows - 1, Math.floor((Math.max(ay, by) + radius) / s));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const i = r * this.cols + c;
      if (this.cells[i] || distToSegment((c + 0.5) * s, (r + 0.5) * s, ax, ay, bx, by) > radius) continue;
      this.cells[i] = 1; this.done++;
    }
  }
}
