// Drives the local WhatsApp page (port 3002, fake Meta) with a STUBBED Meta SDK. Run after: sh scripts/local/whatsapp-test.sh
import { chromium } from 'playwright';
const BASE = 'http://localhost:3002', OUT = process.argv[2] || '.';
const WABA = String(800000000000 + Math.floor(Math.random() * 1e6));
const SDK = `window.FB={init(){},login(cb){setTimeout(()=>{
  if(window.__waMode==='cancel'){window.dispatchEvent(new MessageEvent('message',{origin:'https://www.facebook.com',data:JSON.stringify({type:'WA_EMBEDDED_SIGNUP',event:'CANCEL',data:{current_step:'PHONE_NUMBER_SETUP'}})}));cb({authResponse:null});return;}
  cb({authResponse:{code:'fakecode-${WABA}'}});
  window.dispatchEvent(new MessageEvent('message',{origin:'https://www.facebook.com',data:JSON.stringify({type:'WA_EMBEDDED_SIGNUP',event:'FINISH',data:{messaging_account_ids:['${WABA}'],phone_number_id:'${WABA}9'}})}));},200);}};
  setTimeout(()=>window.fbAsyncInit&&window.fbAsyncInit(),0);`;
const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
await p.addInitScript(() => { window.__waMode = 'cancel'; });
const errors = []; p.on('pageerror', (e) => errors.push(String(e))); p.on('dialog', (d) => d.accept());
await p.route('**/connect.facebook.net/**', (r) => r.fulfill({ contentType: 'text/javascript', body: SDK }));
const ok = (name, cond) => { console.log(cond ? 'PASS' : 'FAIL', name); if (!cond) process.exitCode = 1; };
await p.goto(`${BASE}/auth/signin`, { waitUntil: 'domcontentloaded' }); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(2500);
for (let i = 0; i < 6; i++) { await p.locator('#signin-email').fill('demo@runvax.test'); await p.locator('#signin-password').fill('local-demo-1234'); if ((await p.locator('#signin-password').inputValue()) === 'local-demo-1234') break; await p.waitForTimeout(1500); }
await p.locator('form button[type=submit]').first().click(); await p.waitForURL((u) => !u.pathname.startsWith('/auth'), { timeout: 120000 });
await p.goto(`${BASE}/client-acquisition/channels/whatsapp`); await p.getByRole('heading', { name: 'WhatsApp' }).waitFor({ timeout: 60000 });
await p.getByText('No WhatsApp accounts connected yet').waitFor({ timeout: 20000 }).then(() => ok('empty state shown', true), () => ok('empty state shown', false));
await p.screenshot({ path: `${OUT}/1-empty.png` });
// cancel first
await p.getByRole('button', { name: /Connect WhatsApp/ }).click();
await p.getByText(/cancelled/i).waitFor({ timeout: 15000 }); ok('cancel says nothing changed', await p.getByText(/Nothing was changed/).isVisible());
await p.evaluate(() => { window.__waMode = 'finish'; });
await p.getByRole('button', { name: /Connect WhatsApp/ }).click();
await p.getByText(/WhatsApp connected|Reconnected/).waitFor({ timeout: 20000 });
await p.getByText(`Demo Business ${WABA}`).first().waitFor({ timeout: 15000 });
await p.screenshot({ path: `${OUT}/2-connected.png` });
ok('connection card with fake name', await p.getByText(`Demo Business ${WABA}`).first().isVisible()); ok('phone shown', await p.getByText('+234 800 000 0001').isVisible());
ok('status Connected', await p.getByText('Connected', { exact: true }).first().isVisible());
ok('no token in page', !(await p.content()).includes('EAAFAKE'));
ok('WhatsApp in the sidebar', await p.getByRole('link', { name: 'WhatsApp' }).first().isVisible());
ok('number asks who answers', await p.getByText('Who answers this number?').isVisible());
await p.locator('select[id^=pick-]').selectOption({ label: 'Demo receptionist' });
await p.getByRole('button', { name: /Assign and start/ }).click(); await p.getByText('The agent now answers messages to this number.').waitFor({ timeout: 15000 });
await p.getByText('Answering', { exact: true }).waitFor({ timeout: 15000 }).catch(() => {});
ok('agent shown as answering', await p.getByText('Demo receptionist').first().isVisible() && await p.getByText('Answering', { exact: true }).isVisible());
await p.screenshot({ path: `${OUT}/2b-assigned.png` });
await p.getByRole('button', { name: 'Pause' }).click(); await p.getByText(/Paused\. Messages are saved/).waitFor({ timeout: 15000 }); await p.getByRole('button', { name: 'Start answering' }).waitFor({ timeout: 15000 }).catch(() => {}); ok('pause works', await p.getByRole('button', { name: 'Start answering' }).isVisible());
await p.getByRole('button', { name: 'Start answering' }).click(); await p.getByText('The agent is answering again.').waitFor({ timeout: 15000 });
await p.getByRole('button', { name: /Sync/ }).first().click(); await p.getByText('Updated from Meta.').waitFor({ timeout: 15000 }); ok('sync works', true);
await p.getByRole('button', { name: /Disconnect/ }).first().click(); await p.getByText(/Disconnected\. Your conversations are kept/).waitFor({ timeout: 15000 });
await p.waitForTimeout(500); await p.screenshot({ path: `${OUT}/3-disconnected.png` });
ok('disconnected card gone from list', (await p.getByText(`Demo Business ${WABA}`).count()) === 0);
ok('no page errors', errors.length === 0); if (errors.length) console.log(errors);
await b.close();
