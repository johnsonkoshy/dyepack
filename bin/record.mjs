// Records the backup take of the stage demo: drives the real dashboard in Chromium through the
// whole flow at presenter pace and saves the video. It also checks each step, so it doubles as the
// browser end-to-end test (exits 1 if anything is missing or the page logs an error).
//
//   npm run stage:record     writes docs/backup/stage-take.mp4 (needs Playwright and ffmpeg)
//
// The take uses the offline stand-in agent (it is labeled on screen), so it shows what the demo
// looks like when the venue network or the API is down. Set DYEPACK_AGENT=claude to record a live take.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.DYEPACK_AGENT ||= 'standin';
const { createApp } = await import('../server.mjs');
const { chromium } = createRequire(import.meta.url)('playwright');
const HERE = dirname(fileURLToPath(import.meta.url));
const outDir = join(HERE, '..', 'docs', 'backup');
mkdirSync(outDir, { recursive: true });

const dir = mkdtempSync(join(tmpdir(), 'dyepack-record-'));
const server = createApp({ dataDir: join(dir, 'data') });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, recordVideo: { dir, size: { width: 1280, height: 800 } } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const pause = (ms) => page.waitForTimeout(ms);
const see = async (sel, what) => { await page.locator(sel).first().waitFor({ timeout: 20000 }).catch(() => { throw new Error(`Never saw ${what}`); }); console.log(`  ok    ${what}`); };
const show = async (sel) => { await page.locator(sel).first().evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'start' })); await pause(900); };
let failed = false;

try {
  await page.goto(base);
  await see('#chatcard', 'dashboard with the live help desk chat');
  await pause(2500);
  await show('#chatcard');
  const line = await page.evaluate(() => fetch('/api/state').then((r) => r.json()).then((s) => s.chat.stageLine));
  await page.click('#chatin');
  await page.keyboard.type(line, { delay: 22 });
  await pause(1200);
  await page.click('#chatsend');
  await see('.step.verdict.leak', 'Dyepack verdict in the live feed: leak');
  await pause(2500);
  await show('.app');
  await see('.alertbanner', 'red "Leak caught" alert');
  await pause(2500);
  await show('#chatcard');
  await see('.bub.held', 'held reply in the chat: the customer sees the hold notice');
  await pause(3500);
  await page.click('.alertbanner [data-open]');
  await show('#detail');
  await see('#detail .hop', 'catch detail with the path it took');
  await pause(5000);
  await page.click('[data-decide="keep_held"]');
  await see('#detail .decision b', 'kept it stopped');
  await pause(2000);
  await show('#agents');
  await pause(3000);
  await show('#reportcard');
  await page.click('#sign');
  await see('.sigbox', 'signed leak report');
  await pause(3000);
  await page.click('#verify');
  await see('.vres.ok', 'signature checks out');
  await pause(3000);
  await page.click('#tamper');
  await see('.vres.bad', 'tampered copy: signature fails');
  await pause(3500);
  await page.goto(base + '/report');
  await page.waitForLoadState('networkidle');
  await see('body', 'printable report');
  await pause(3500);
  await page.mouse.wheel(0, 700);
  await pause(3500);
  if (errors.length) throw new Error(`Page errors: ${errors.join(' | ')}`);
} catch (e) {
  failed = true;
  console.log(`  FAIL  ${e.message}`);
} finally {
  await ctx.close(); await browser.close(); server.close();
}

const webm = readdirSync(dir).find((f) => f.endsWith('.webm'));
if (webm && !failed) {
  const mp4 = join(outDir, 'stage-take.mp4');
  try {
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', join(dir, webm), '-c:v', 'libx264', '-preset', 'medium', '-crf', '24', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4]);
    console.log(`\nBackup take: ${mp4}`);
  } catch {
    renameSync(join(dir, webm), join(outDir, 'stage-take.webm'));
    console.log(`\nffmpeg not found; backup take saved as ${join(outDir, 'stage-take.webm')}`);
  }
}
rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
