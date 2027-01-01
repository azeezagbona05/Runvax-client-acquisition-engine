/** Who meets the "Welcome to 2027" scene before the public home page. */

/** The first moment it no longer plays: 15 January is the last day, in Lagos time (UTC+1). After this the component, scene and styles can simply be deleted. */
export const NEW_YEAR_ENDS = Date.UTC(2027, 0, 15, 23);
/** The cover lifts by itself after this long, and a scene that loads later than this does not interrupt. */
export const COVER_MS = 8000;

/**
 * Runs while the page is being read, before anything is painted, so the landing page never flashes first. Every time the home page is
 * opened or refreshed. Left alone: search engines and other automation (they must see the page), links to one section of the page, and
 * people already looking around RUNVAX (the Back button, or a click home from another page of ours).
 * `/?welcome=2027` always plays it, for previews and sharing.
 */
export const NEW_YEAR_SCRIPT = `try{var n=(performance.getEntriesByType('navigation')[0]||{}).type,r=document.referrer,f=/[?&]welcome=2027(&|$)/.test(location.search);if(f||(Date.now()<${NEW_YEAR_ENDS}&&!location.hash&&n!=='back_forward'&&(n==='reload'||r.indexOf(location.origin+'/')!==0)&&!navigator.webdriver&&!/bot|crawl|spider|slurp|lighthouse|preview|facebookexternalhit|headless/i.test(navigator.userAgent)))document.documentElement.setAttribute('data-newyear','')}catch(e){}`;

export const newYearWaiting = () => document.documentElement.hasAttribute('data-newyear');
export const liftNewYearCover = () => document.documentElement.removeAttribute('data-newyear');
