/** Who meets the "Welcome to 2027" scene before the public home page. */

export const NEW_YEAR_KEY = 'rvx_welcome_2027';
/** The first moment it no longer plays. After this the component, scene and styles can simply be deleted. */
export const NEW_YEAR_ENDS = Date.UTC(2027, 1, 1);
/** The cover lifts by itself after this long, and a scene that loads later than this does not interrupt. */
export const COVER_MS = 8000;

/**
 * Runs while the page is being read, before anything is painted, so the landing page never flashes first. Once per browser.
 * Left alone: search engines and other automation (they must see the page), and links to one section of the page.
 * `/?welcome=2027` always plays it, for previews and sharing.
 */
export const NEW_YEAR_SCRIPT = `try{var f=/[?&]welcome=2027(&|$)/.test(location.search);if(f||(Date.now()<${NEW_YEAR_ENDS}&&!location.hash&&!navigator.webdriver&&!/bot|crawl|spider|slurp|lighthouse|preview|facebookexternalhit|headless/i.test(navigator.userAgent)&&!localStorage.getItem('${NEW_YEAR_KEY}')))document.documentElement.setAttribute('data-newyear','')}catch(e){}`;

export const newYearWaiting = () => document.documentElement.hasAttribute('data-newyear');
export const liftNewYearCover = () => document.documentElement.removeAttribute('data-newyear');
export function markNewYearSeen(): void {
  try { localStorage.setItem(NEW_YEAR_KEY, '1'); } catch { /* storage blocked: the script above never starts it there */ }
}
