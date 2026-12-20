// Records "Your AI Career Agent" against a LOCAL server + throwaway database. Never point BASE at production.
// usage: node record-agent.mjs <workdir>   env: BASE (default http://localhost:3200), EMAIL, PASS
import { chromium } from '/Users/user/Documents/ai-prospect-tool/node_modules/playwright/index.mjs';
import fs from 'node:fs'; import path from 'node:path';

const work = process.argv[2];
const BASE = process.env.BASE ?? 'http://localhost:3200';
if (!/localhost|127\.0\.0\.1/.test(BASE)) throw new Error('Refusing to record against a non-local server');
const EMAIL = process.env.EMAIL ?? 'azeez.demo@example.com', PASS = process.env.PASS ?? 'Demo-Pass-2026!';
const dur = JSON.parse(fs.readFileSync(path.join(work, 'audio/durations.json')));
fs.rmSync(path.join(work, 'video'), { recursive: true, force: true });
const ARGS = ['--disable-features=BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights,PrivateNetworkAccessRespectPreflightResults,LocalNetworkAccessChecks,LocalNetworkAccessChecksWebSockets'];
const SEED = () => { try { localStorage.setItem('runvax_welcome_seen', '1'); localStorage.setItem('pwa_dismissed_at', String(Date.now())); localStorage.setItem('runvax_v2_popup_seen_at', String(Date.now())); localStorage.setItem('runvax_v2_banner_seen_at', String(Date.now())); } catch {} };

const browser = await chromium.launch({ headless: true, args: ARGS });
// Log in first, in a separate context, so the recording starts inside the app.
const pre = await browser.newContext({ viewport: { width: 1536, height: 864 } }); await pre.addInitScript(SEED);
const pp = await pre.newPage(); pp.setDefaultTimeout(90_000);
await pp.goto(BASE + '/auth/signin', { waitUntil: 'domcontentloaded' }); await pp.waitForLoadState('networkidle').catch(() => {}); await pp.waitForTimeout(2500);
for (let i = 0; i < 6; i++) { await pp.locator('#signin-email').fill(EMAIL); await pp.locator('#signin-password').fill(PASS); if ((await pp.locator('#signin-password').inputValue()) === PASS) break; await pp.waitForTimeout(1500); }
await pp.locator('form button[type=submit]').click(); await pp.waitForURL((u) => !u.pathname.startsWith('/auth'), { timeout: 90_000 });
const state = await pre.storageState(); await pre.close();

const ctx = await browser.newContext({ storageState: state, viewport: { width: 1536, height: 864 }, recordVideo: { dir: path.join(work, 'video'), size: { width: 1536, height: 864 } }, locale: 'en-NG', timezoneId: 'Africa/Lagos' });
await ctx.addInitScript(SEED);
await ctx.addInitScript(() => {
  const mk = () => {
    if (document.getElementById('__cur')) return;
    const c = document.createElement('div'); c.id = '__cur';
    c.style.cssText = 'position:fixed;z-index:2147483647;width:22px;height:22px;border-radius:50%;background:rgba(147,51,234,.35);border:2px solid #9333ea;pointer-events:none;left:-50px;top:-50px;transform:translate(-50%,-50%);transition:left .05s,top .05s';
    const k = document.createElement('div'); k.id = '__cap';
    k.style.cssText = 'position:fixed;z-index:2147483646;left:50%;bottom:26px;transform:translateX(-50%);max-width:1100px;padding:12px 26px;border-radius:14px;background:rgba(15,23,42,.88);color:#fff;font:600 21px/1.35 Inter,system-ui,sans-serif;text-align:center;pointer-events:none;display:none;box-shadow:0 8px 30px rgba(0,0,0,.3)';
    document.documentElement.append(c, k);
    const m = document.cookie.match(/(?:^|; )__cap=([^;]*)/); const cap = m ? decodeURIComponent(m[1]) : localStorage.getItem('__capText'); if (cap) { k.textContent = cap; k.style.display = 'block'; }
    const pos = JSON.parse(sessionStorage.getItem('__pos') || '[-50,-50]'); c.style.left = pos[0] + 'px'; c.style.top = pos[1] + 'px';
  };
  document.addEventListener('DOMContentLoaded', mk); if (document.readyState !== 'loading') mk();
  document.addEventListener('mousemove', (e) => { const c = document.getElementById('__cur'); if (c) { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; } try { sessionStorage.setItem('__pos', JSON.stringify([e.clientX, e.clientY])); } catch {} }, true);
  const st = document.createElement('style'); st.textContent = 'nextjs-portal{display:none!important}'; document.addEventListener('DOMContentLoaded', () => document.head.append(st));
});
// The pretend customer website: a page with the RUNVAX chat script installed, exactly as a customer would paste it.
await ctx.addInitScript(() => { // the demo uses the owner's real CV: contact details are masked on screen
  const EM = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, PH = /\+?\d[\d\s().-]{8,}\d/g, AD = /13b\s+olayinka[^,;\n]*(,\s*Ayobo)?(,\s*Lagos){0,2}[^;\n]{0,30}/gi;
  const mask = (t) => t.replace(EM, (m) => m[0] + '\u2022\u2022\u2022\u2022@' + m.split('@')[1].replace(/^[^.]*/, '\u2022\u2022\u2022')).replace(AD, 'Lagos, Nigeria').replace(PH, '+234 \u2022\u2022\u2022 \u2022\u2022\u2022 \u2022\u2022\u2022\u2022');
  setInterval(() => {
    try {
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n; const edit = [];
      while ((n = w.nextNode())) { const t = n.nodeValue; if (t && /@|\d[\d\s().-]{7,}\d|olayinka/i.test(t) && n.parentElement && !['SCRIPT', 'STYLE'].includes(n.parentElement.tagName)) { const m = mask(t); if (m !== t) edit.push([n, m]); } }
      edit.forEach(([n, m]) => { n.nodeValue = m; });
      document.querySelectorAll('input,textarea').forEach((i) => { const v = i.value || ''; if (/@|^\+?\d[\d\s]{7,}|olayinka/i.test(v) && !i.closest('#__cap')) { i.style.filter = 'blur(7px)'; } });
    } catch {}
  }, 200);
});
await ctx.addInitScript(() => {
  const mk = () => {
    if (document.getElementById('__timer')) return;
    const t = document.createElement('div'); t.id = '__timer';
    t.style.cssText = 'position:fixed;z-index:2147483646;top:14px;left:50%;transform:translateX(-50%);display:none;padding:8px 20px;border-radius:999px;background:rgba(15,23,42,.92);color:#fff;font:700 22px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.04em;box-shadow:0 4px 18px rgba(0,0,0,.25)';
    document.documentElement.append(t);
    const tick = () => { let a = 0, z = 0; try { a = Number(localStorage.getItem('__tStart') || 0); z = Number(localStorage.getItem('__tStop') || 0); } catch {} if (!a) { t.style.display = 'none'; return; } const s = Math.floor(((z || Date.now()) - a) / 1000); const mm = String(Math.floor(s / 60)).padStart(2, '0'), ss = String(s % 60).padStart(2, '0'); t.style.display = 'block'; t.style.background = z ? 'rgba(22,163,74,.95)' : 'rgba(15,23,42,.92)'; t.textContent = (z ? 'Live in ' : '\u23F1 ') + mm + ':' + ss; };
    setInterval(tick, 250); tick();
  };
  document.addEventListener('DOMContentLoaded', mk); if (document.readyState !== 'loading') mk();
});
const page = await ctx.newPage(); page.setDefaultTimeout(120_000);
const t0 = Date.now(); const starts = {}; const cuts = []; let sceneEnd = 0;
const now = () => (Date.now() - t0) / 1000; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let curCap = '';
async function caption(text) { curCap = text; await page.evaluate((t) => { try { localStorage.setItem('__capText', t); document.cookie = '__cap=' + encodeURIComponent(t) + ';path=/;max-age=3600'; } catch {} const k = document.getElementById('__cap'); if (k) { k.textContent = t; k.style.display = t ? 'block' : 'none'; } }, text).catch(() => {}); }
async function move(box) { await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 22 }); }
async function click(loc, opts = {}) { await loc.scrollIntoViewIfNeeded(); const b = await loc.boundingBox(); if (b) await move(b); await sleep(250); await loc.click({ force: true, ...opts }); await sleep(350); }
async function typeSure(loc, text, delay = 28) { for (let k = 0; k < 6; k++) { await loc.fill(''); await click(loc); await loc.pressSequentially(text, { delay }); await sleep(300); if ((await loc.inputValue()) === text) return; await page.waitForTimeout(1500); } throw new Error('typing did not stick'); }
async function hover(loc, ms = 1300) { const b = await loc.boundingBox().catch(() => null); if (b) await move(b); await sleep(ms); }
async function smoothScroll(by, steps = 6) { for (let i = 0; i < steps; i++) { await page.mouse.wheel(0, by / steps); await sleep(450); } }
// A wait for the AI: whatever lasts longer than the narration is sped up in the final video.
async function slow(p) { const from = now(); const r = await p; const to = now(); const f = Math.max(from + 2, sceneEnd + 0.6); if (to - f > 4) cuts.push({ from: f, to, factor: 10 }); return r; }
async function scene(id, cap, fn) {
  console.log('▶', id); starts[id] = now(); sceneEnd = starts[id] + dur[id]; const s = Date.now();
  await caption(cap);
  try { await fn(); } catch (e) { await page.screenshot({ path: path.join(work, `fail-${id}.png`) }).catch(() => {}); throw e; }
  const left = (dur[id] + 0.8) * 1000 - (Date.now() - s); if (left > 0) await sleep(left);
}
const go = async (u) => { await page.goto(BASE + u, { waitUntil: 'domcontentloaded' }); await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(1200); await caption(curCap); };
const card = (id, sub, extra = '') => page.evaluate(([id, sub, extra, base]) => { const d = document.createElement('div'); d.id = id; d.style.cssText = 'position:fixed;inset:0;z-index:2147483645;background:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:Inter,system-ui,sans-serif;text-align:center'; d.innerHTML = `<img src="${base}/logo-horizontal.png" style="width:min(820px,80vw)"><div style="font-size:34px;font-weight:700;margin-top:30px;color:#4c1d95">${sub}</div><div style="font-size:23px;margin-top:20px;color:#475569">${extra}</div>`; document.body.append(d); }, [id, sub, extra, BASE]);


const RESUME = '/Users/user/Downloads/resume (2).pdf';
const setTimer = (k) => page.evaluate((k) => { try { if (k === 'start') { localStorage.setItem('__tStart', String(Date.now())); localStorage.removeItem('__tStop'); } else localStorage.setItem('__tStop', String(Date.now())); } catch {} }, k);
const tab = (name) => page.getByRole('tab', { name, exact: true });

await go('/'); await go('/client-acquisition');

await scene('intro', 'Your AI Career Agent', async () => { await card('__title', 'Your AI Career Agent', 'Searches for jobs every day · Writes your CV and cover letter · Tracks every reply', 'Deployed in minutes · AI Agent Studio · runvax.com'); await sleep(800); });

await scene('studio', 'AI Agent Studio → Career Agent', async () => {
  await page.evaluate(() => document.getElementById('__title')?.remove()); await sleep(1200);
  const sw = page.getByRole('button', { name: /AI Agent Studio|Prospecting/ }).first();
  await click(sw); await sleep(900);
  const opt = page.getByRole('menuitem', { name: /AI Agent Studio/ }).or(page.getByRole('option', { name: /AI Agent Studio/ })).or(page.getByText('AI Agent Studio').last());
  if (!/studio|career|agents/i.test(page.url())) { await click(opt.first()); await sleep(1200); }
  await click(page.getByRole('link', { name: 'Career Agent' }).first()); await page.waitForURL('**/career'); await page.waitForLoadState('networkidle').catch(() => {}); await sleep(1200);
});

await scene('upload', 'Step 1 · Upload your CV', async () => {
  await setTimer('start');
  const b = await page.getByRole('button', { name: /Choose a CV/ }).boundingBox(); if (b) await move(b); await sleep(700);
  await page.locator('input[type=file]').setInputFiles(RESUME);
  await slow(page.getByRole('button', { name: 'Confirm this is accurate' }).waitFor({ timeout: 180_000 }));
});

await scene('confirm', 'The AI reads it. It never invents anything.', async () => {
  await page.getByText('This is what was read from your CV').scrollIntoViewIfNeeded(); await sleep(1200);
  await smoothScroll(420, 4); await sleep(500);
  const left = page.getByText(/were left out/).first(); if (await left.isVisible().catch(() => false)) { await left.scrollIntoViewIfNeeded(); await hover(left, 2200); }
  await click(page.getByRole('button', { name: 'Confirm this is accurate' }));
  await sleep(800);
});

await scene('prefs', 'Step 2 · The AI fills in your job search', async () => {
  await click(page.getByRole('button', { name: /^Next/ }));
  await slow(page.getByText(/Filled in from your CV/).waitFor({ timeout: 120_000 })); await sleep(900);
  await hover(page.getByText('What job are you looking for?'), 1500);
  await smoothScroll(300, 3); await hover(page.getByText('Your level'), 1500);
});

await scene('sources', 'Step 3 · Where to look, and how often', async () => {
  await click(page.getByRole('button', { name: /^Next/ })); await page.getByText('Where should it look?').waitFor(); await sleep(1000);
  await click(page.getByRole('radio', { name: 'Every day' })); await sleep(800);
  await page.getByLabel('Minimum match').fill('60'); await hover(page.getByLabel('Minimum match'), 1800);
});

await scene('perm', 'Step 4 · You stay in control', async () => {
  await click(page.getByRole('button', { name: /^Next/ })); await page.getByText('What may the agent do with a good match?').waitFor(); await sleep(900);
  await click(page.getByText('Prepare applications only').first()); await sleep(1500);
  await hover(page.getByText('Email me reminders'), 1500);
});

await scene('deploy', 'Step 5 · Deploy', async () => {
  await click(page.getByRole('button', { name: /^Next/ })); await page.getByText('Here is your setup').waitFor(); await sleep(1800);
  await click(page.getByRole('button', { name: /Deploy my Career Agent/ }));
  await page.getByRole('tablist', { name: 'Career Agent sections' }).waitFor({ timeout: 60_000 }); await setTimer('stop'); await sleep(2500);
});

await scene('search', 'Job discovery · every day, by itself', async () => {
  await click(tab('Job discovery')); await sleep(1000);
  await click(page.getByRole('button', { name: 'Search now' }));
  await slow(page.getByLabel('Search result').waitFor({ timeout: 180_000 })); await sleep(2500);
});

await scene('matches', 'Your matches, best first', async () => {
  await click(tab('Matched opportunities')); await sleep(1500);
  if (await page.getByText(/No jobs at \d+% or above/).isVisible().catch(() => false)) { await click(page.getByRole('button', { name: 'All found' })); await sleep(1200); }
  await smoothScroll(400, 4); await sleep(800);
});

await scene('prepare', 'One click: a CV and cover letter for this exact job', async () => {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' })); await sleep(900);
  const prep = page.getByRole('button', { name: 'Prepare application' }).first();
  await click(prep);
  await slow(page.getByRole('button', { name: /Application: prepared/ }).first().waitFor({ timeout: 240_000 })); await sleep(900);
  await click(tab('Applications')); await sleep(900);
  await click(page.getByRole('button', { name: 'Review application' }).first()); await sleep(1200);
  await page.getByText('Tailored CV summary').first().scrollIntoViewIfNeeded(); await sleep(1500); await smoothScroll(600, 6);
});

await scene('approve', 'You approve. Then you send.', async () => {
  const appr = page.getByRole('button', { name: /^Approve$/ }).first(); await appr.scrollIntoViewIfNeeded(); await click(appr); await sleep(1500);
  const applied = page.getByRole('button', { name: 'I applied myself' }).first(); await applied.scrollIntoViewIfNeeded(); await click(applied); await sleep(1500);
});

// the example employer reply is written for whichever job was prepared
const jobInfo = await page.evaluate(() => { const t = [...document.querySelectorAll('div')].find((d) => /% match · via/.test(d.textContent || '') && d.children.length === 0); const title = t?.previousElementSibling?.textContent || ''; const company = (t?.textContent || '').split(' · ')[0]; return { title, company }; });
const TITLE = jobInfo.title || 'the role', COMPANY = jobInfo.company || 'your company';
const EMAIL_TEXT = `Subject: Interview invitation: ${TITLE}\n\nHi Azeez,\n\nThank you for applying for the ${TITLE} position at ${COMPANY}. We were impressed by your background and would like to invite you to a video interview on Tuesday 17 November 2026 at 2:00 PM.\n\nPlease join using this link: https://meet.google.com/abc-defg-hij\n\nKind regards,\nTalent Team, ${COMPANY}`;

await scene('reply', 'Paste an employer reply. RUNVAX reads it.', async () => {
  await click(tab('Responses')); await sleep(1000);
  const box = page.getByLabel('Employer email'); await typeSure(box, EMAIL_TEXT, 6); await sleep(600);
  await click(page.getByRole('button', { name: 'Read this email' }));
  await page.getByLabel('Proposed reading').waitFor({ timeout: 60_000 }); await sleep(1500);
  const sel = page.getByLabel('Which application?'); const v = await sel.locator('option').nth(1).getAttribute('value').catch(() => null); if (v) await sel.selectOption(v); await sleep(900);
  await click(page.getByRole('button', { name: 'Confirm and save' })); await sleep(1500);
});

await scene('interview', 'Interview coach: prepared for every interview', async () => {
  await click(tab('Interviews')); await sleep(1200);
  const prep = page.getByRole('button', { name: /Prepare me/ }).first(); await prep.waitFor({ timeout: 30_000 }); await click(prep);
  await slow(page.getByRole('button', { name: /Refresh preparation/ }).first().waitFor({ timeout: 180_000 })); await sleep(1200); await smoothScroll(500, 5);
});

await scene('outro', 'RUNVAX · runvax.com', async () => { await card('__end', 'Your AI Career Agent', 'Search every day · Tailored CV and cover letter · Every reply tracked · Every interview prepared', 'Create yours at runvax.com'); await sleep(800); });

await page.waitForTimeout(1500);
await ctx.close(); await browser.close();
fs.writeFileSync(path.join(work, 'starts.json'), JSON.stringify(starts, null, 2));
fs.writeFileSync(path.join(work, 'cuts.json'), JSON.stringify(cuts, null, 2));
console.log('recorded', starts, cuts);
