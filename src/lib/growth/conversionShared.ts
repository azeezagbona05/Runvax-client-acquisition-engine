// Rules that turn the funnel into things to fix. Pure, so they can be tested. Every message states the numbers behind it.
export interface Funnel { visitors: number; signupPage: number; accounts: number; verified: number; activated: number; paying: number }
export interface LandingRow { path: string; visitors: number; reached: number; accounts: number }

const pc = (a: number, b: number) => `${((a / b) * 100).toFixed(1)}%`;
/** Below these counts a percentage is noise, so no advice is given. */
export const MIN_VISITORS = 50;
export const MIN_ACCOUNTS = 10;

export function insights(f: Funnel, pages: LandingRow[]): string[] {
  const out: string[] = [];
  if (f.visitors >= MIN_VISITORS && f.signupPage / f.visitors < 0.03) out.push(`Only ${f.signupPage} of ${f.visitors} visitors (${pc(f.signupPage, f.visitors)}) open sign-up. Make the sign-up link clearer on the pages people land on.`);
  if (f.signupPage >= 20 && f.accounts < f.signupPage * 0.3) out.push(`${f.accounts} accounts from ${f.signupPage} sign-up page visitors (${pc(f.accounts, f.signupPage)}). Test the sign-up form: fewer fields, Google sign-in first, and check for errors on phones.`);
  if (f.accounts >= MIN_ACCOUNTS && f.verified / f.accounts < 0.6) out.push(`Only ${f.verified} of ${f.accounts} new accounts (${pc(f.verified, f.accounts)}) verified their email. Check the verification email arrives and is not marked as spam.`);
  if (f.accounts >= MIN_ACCOUNTS && f.activated / f.accounts < 0.4) out.push(`Only ${f.activated} of ${f.accounts} new accounts (${pc(f.activated, f.accounts)}) ran a search or saved a prospect. The first screen after sign-up should lead straight to that.`);
  for (const p of pages.filter((x) => x.visitors >= MIN_VISITORS && x.reached === 0).slice(0, 5)) out.push(`${p.path}: ${p.visitors} visitors landed and none opened sign-up. Add a clear call to action that matches what the page is about.`);
  return out;
}
