import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM || (process.env.HOME + '/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome'), args: ['--no-sandbox'] });
await fs.mkdir('/tmp/forge-qa', { recursive: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
const failedRequests = [];
page.on('response', r => { if (r.status() >= 400) failedRequests.push({ status: r.status(), url: r.url() }); });
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', e => errors.push('pageerror: ' + e.message));

await page.goto('http://127.0.0.1:8123/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);
await page.keyboard.press('Control+Shift+P');
await page.waitForTimeout(500);
await page.keyboard.type('REZE: Open REZE Chat');
await page.waitForTimeout(500);
await page.keyboard.press('Enter');
await page.waitForTimeout(2500);

let forge = null;
for (let i = 0; i < 40 && !forge; i++) {
  for (const frame of page.frames()) {
    try {
      if (!(await frame.locator('#composer').isVisible())) continue;
      await frame.waitForFunction(() => {
        const pill = document.getElementById('modelPill');
        return pill && pill.textContent.trim() && pill.textContent.trim() !== 'Model';
      }, null, { timeout: 4000 });
      forge = frame; break;
    } catch {}
  }
  if (!forge) await page.waitForTimeout(250);
}

await page.screenshot({path:'/tmp/reze-topbar.png'});
console.log(await page.locator('[aria-label]').evaluateAll(es=>es.map(e=>[e.getAttribute('role'),e.getAttribute('aria-label')]).filter(x=>/theme/i.test(x[1]))));
await page.getByLabel('REZE: Choose Theme', {exact:false}).first().click();
await page.waitForTimeout(1500);
let gallery;
for(const f of page.frames())if(await f.locator('#grid').count())gallery=f;
if(!gallery)throw Error('Theme gallery missing');
if(await gallery.locator('.theme').count()!==24)throw Error('Missing themes');
await gallery.locator('#search').fill('Midnight Bloom');
await gallery.getByRole('button',{name:'Preview',exact:true}).click();
await page.waitForTimeout(1200);
await gallery.waitForFunction(()=>getComputedStyle(document.body).backgroundColor==='rgb(23, 19, 34)',null,{timeout:10000});
await page.screenshot({path:'/tmp/reze-theme-gallery.png'});
await gallery.locator('#cancel').click();
await gallery.locator('#search').fill('');
await gallery.locator('#filter').selectOption('light');
if(await gallery.locator('.theme').count()!==7)throw Error('Light theme filter failed');
await gallery.locator('#filter').selectOption('all');
await gallery.locator('.theme').first().getByRole('button',{name:'Favourite',exact:true}).click();
await page.waitForTimeout(300);
await gallery.locator('#filter').selectOption('favorites');
if(await gallery.locator('.theme').count()<1)throw Error('Favorite missing');
await gallery.locator('.theme').first().getByRole('button',{name:'Unfavourite',exact:true}).click();
console.log('Gallery: 24 themes, search, preview/cancel, light filter and favourites passed.');
await browser.close();
