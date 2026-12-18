#!/usr/bin/env node
/**
 * Captures the product screenshots used on the public home page (public/home/*.jpg).
 *
 * Runs against a LOCAL app only (it refuses any other host) signed in as a demo account on a
 * throwaway database. Search results are real (live listings via the app's own search), and
 * before every capture phone numbers and the local part of emails are masked, so no personal
 * contact details end up on the public site.
 *
 *   BASE=http://localhost:3230 EMAIL=... PASSWORD=... node scripts/home-shots/capture.mjs [step ...]
 *
 * Steps: login trial discover identify campaign organize engage agents convert career (default: all).
 * The browser session is kept in STATE (default /tmp/rvx-home-shots-state.json) so re-runs
 * don't trip the login rate limiter.
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = process.env.BASE ?? 'http://localhost:3230';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) {
  console.error(`Refusing to run against ${BASE}: local app only.`);
  process.exit(1);
}
const EMAIL = process.env.EMAIL;
const PASSWORD = process.env.PASSWORD;
const STATE = process.env.STATE ?? '/tmp/rvx-home-shots-state.json';
const OUT = resolve(process.env.OUT ?? 'public/home');
const RAW = process.env.RAW; // optional: also keep PNGs here
mkdirSync(OUT, { recursive: true });

const steps = process.argv.slice(2);
const want = (s) => !steps.length || steps.includes(s);

/** Hide personal contact details and transient UI before a capture. */
async function tidy(p) {
  await p.evaluate(() => {
    const phone = /(\+?\d[\d\s().-]{7,}\d)/g;
    const email = /\b([A-Za-z0-9._%+-]+)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walk.nextNode()) nodes.push(walk.currentNode);
    for (const n of nodes) {
      const t = n.nodeValue;
      if (!t || !/\d{3}|@/.test(t)) continue;
      // Keep dates, counts and prices: only long digit runs that look like phone numbers.
      let v = t.replace(phone, (m) => (m.replace(/\D/g, '').length >= 9 ? m.replace(/\d/g, (d, i) => (i < 4 ? d : '•')) : m));
      v = v.replace(email, (_m, _u, d) => `•••••@${d}`);
      if (v !== t) n.nodeValue = v;
    }
    for (const el of document.querySelectorAll('input')) {
      if (/@/.test(el.value)) el.value = el.value.replace(/^[^@]+/, '•••••');
    }
    // Toasts, celebrations and the floating assistant are not part of the screen being shown.
    const css = document.createElement('style');
    css.textContent = '[role="status"].acq-toast,.acq-toast,canvas.confetti,[data-celebration],.confetti-piece{display:none!important}';
    document.head.appendChild(css);
  });
  await p.waitForTimeout(300);
}

async function shot(p, name, opts = {}) {
  await tidy(p);
  const path = `${OUT}/${name}.jpg`;
  await p.screenshot({ path, type: 'jpeg', quality: 82, ...opts });
  if (RAW) await p.screenshot({ path: `${RAW}/${name}.png`, ...opts });
  console.log('saved', path);
}

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  colorScheme: 'light',
  storageState: existsSync(STATE) ? STATE : undefined,
});
await ctx.addInitScript(() => {
  try {
    localStorage.setItem('runvax_welcome_seen', '1');
    localStorage.setItem('pwa_dismissed_at', String(Date.now()));
    for (const k of ['prospecting', 'campaigns', 'agents', 'career', 'automation', 'studio', 'crm', 'inbox', 'templates', 'ai-agents']) localStorage.setItem(`runvax_intro_seen_${k}`, '1');
  } catch { /* */ }
});
const p = await ctx.newPage();
p.setDefaultTimeout(60000);
const go = async (path) => { await p.goto(BASE + path, { waitUntil: 'networkidle', timeout: 120000 }); await p.waitForTimeout(1500); };

try {
  if (want('login') || !existsSync(STATE)) {
    if (!EMAIL || !PASSWORD) throw new Error('Set EMAIL and PASSWORD for the demo account.');
    await go('/auth/signin');
    await p.fill('input[type=email]', EMAIL);
    await p.fill('input[type=password]', PASSWORD);
    await p.locator('form button[type=submit]').first().click();
    await p.waitForURL((u) => !u.pathname.startsWith('/auth'), { timeout: 60000 });
    await ctx.storageState({ path: STATE });
    console.log('signed in →', p.url());
  }

  if (want('trial')) {
    await go('/client-acquisition/find');
    const btn = p.getByRole('button', { name: /Activate \d+ free days/ });
    if (await btn.count()) { await btn.first().click(); await p.waitForTimeout(3000); console.log('trial activated'); }
  }

  if (want('discover')) {
    await go('/client-acquisition/find');
    // Location and category through the real comboboxes.
    const loc = p.locator('#pf-loc');
    await loc.click(); await loc.fill(process.env.PLACE ?? 'Lekki');
    await p.waitForTimeout(800);
    await p.keyboard.press('Enter');
    const ind = p.locator('#pf-ind');
    await ind.click(); await ind.fill(process.env.CATEGORY ?? 'Dental');
    await p.waitForTimeout(800);
    await p.keyboard.press('Enter');
    await p.keyboard.press('Escape');
    const count = p.getByLabel('How many businesses');
    await count.fill(process.env.COUNT ?? '20');
    await p.getByRole('button', { name: /^Find prospects$/ }).click();
    await p.waitForSelector('table tbody tr', { timeout: 120000 });
    await p.waitForTimeout(4000);
    await p.evaluate(() => window.scrollTo(0, 0));
    await shot(p, 'discover-top');
    const table = p.locator('table').first();
    await table.scrollIntoViewIfNeeded();
    await p.evaluate(() => { const t = document.querySelector('table'); if (t) window.scrollBy(0, t.getBoundingClientRect().top - 420); });
    await p.waitForTimeout(800);
    await shot(p, 'discover');
  }
  if (want('identify')) {
    // The search results stay in the page's session; reopen Find and look up published business emails.
    if (!p.url().includes('/client-acquisition/find')) await go('/client-acquisition/find');
    const pickers = p.locator('select[aria-label^="Find people at"]');
    const n = Math.min(await pickers.count(), Number(process.env.LOOKUPS ?? 6));
    for (let i = 0; i < n; i++) {
      await pickers.nth(i).selectOption('biz').catch(() => {});
      await p.waitForTimeout(Number(process.env.LOOKUP_WAIT ?? 12000));
    }
    await p.evaluate(() => { const t = document.querySelector('table'); if (t) window.scrollBy(0, t.getBoundingClientRect().top - 420); });
    await p.waitForTimeout(1500);
    await shot(p, 'identify');
  }

  if (want('engage')) {
    await go('/client-acquisition/automation');
    await p.getByRole('textbox', { name: /What do you want to sell/ }).fill(process.env.GOAL ?? 'Offer our online booking and patient reminder website to dental clinics in Lekki, Lagos. Friendly, short emails.');
    await p.getByRole('button', { name: /Build my campaign/ }).click();
    await p.waitForTimeout(Number(process.env.PLAN_WAIT ?? 25000));
    // The visual workflow is the screen worth showing: scroll the tabs to the top.
    await p.evaluate(() => { const t = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Workflow'); if (t) window.scrollBy(0, t.getBoundingClientRect().top - 90); });
    await p.waitForTimeout(1200);
    await shot(p, 'engage');
    const labels = await p.evaluate(() => Array.from(document.querySelectorAll('button')).map((b) => b.textContent?.trim()).filter(Boolean).slice(0, 80));
    console.log('engage buttons:', JSON.stringify(labels));
  }

  if (want('addleads')) {
    // Add the businesses whose published email was found to the campaign the builder created.
    // Results live only in the open page, so this runs straight after discover/identify.
    if (!(await p.locator('table tbody tr').count())) throw new Error('Run addleads together with discover (and identify).');
    const sel = p.getByLabel('Add to campaign');
    await p.waitForFunction(() => (document.querySelector('select[aria-label="Add to campaign"]')?.options.length ?? 0) > 1, null, { timeout: 30000 }).catch(() => {});
    const opts = await sel.locator('option').allTextContents();
    const name = opts.find((o) => o && !/Choose a campaign/.test(o));
    if (!name) throw new Error('No campaign to add to; run the engage step first.');
    await sel.selectOption({ label: name });
    const also = p.getByLabel(/Also add unverified and business-only emails/);
    if (await also.count()) await also.check();
    await p.locator('label', { hasText: /Select all \d+/ }).locator('input').check();
    await p.waitForTimeout(600);
    await p.getByRole('button', { name: /Add \d+ ready to campaign/ }).click();
    await p.waitForTimeout(4000);
    console.log('added to', name);
  }

  const page = async (path, name, scrollY = 0, wait = 2500) => {
    await go(path);
    await p.waitForTimeout(wait);
    if (scrollY) { await p.evaluate((y) => window.scrollTo(0, y), scrollY); await p.waitForTimeout(800); }
    await shot(p, name);
  };
  if (want('organize')) await page('/client-acquisition/leads', 'organize');
  if (want('campaign')) {
    await go('/client-acquisition/campaigns');
    const first = p.locator('a[href^="/client-acquisition/campaigns/"]').first();
    if (await first.count()) { await first.click(); await p.waitForLoadState('networkidle'); await p.waitForTimeout(3000); }
    await shot(p, 'campaign');
  }
  if (want('convert')) await page(process.env.CONVERT_PATH ?? '/client-acquisition/inbox', 'convert');
  if (want('agents')) await page(process.env.AGENTS_PATH ?? '/client-acquisition/agents/new', 'agents');
  if (want('career')) await page('/client-acquisition/career', 'career');

} catch (e) {
  console.error('FAILED:', e.message);
  await p.screenshot({ path: '/tmp/rvx-home-shots-error.png' });
  process.exitCode = 1;
} finally {
  await ctx.storageState({ path: STATE }).catch(() => {});
  await browser.close();
}
