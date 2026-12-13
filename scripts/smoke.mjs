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
const report = { frames: page.frames().length, forge: !!forge, errors, checks: {} };
const check = (name, ok, detail) => { report.checks[name] = { ok: !!ok, detail }; };

if (forge) {
  const formatting = await forge.evaluate(() => {
    const node=renderMessage('# Summary\n**Done** with `code`\n- One\n- Two\n```js\nconst x = "<img src=x onerror=alert(1)>";\n```\n<script>alert(1)</script>');
    return {heading:node.querySelector('h2')?.textContent,bold:node.querySelector('strong')?.textContent,items:node.querySelectorAll('li').length,code:node.querySelector('pre code')?.textContent,unsafe:node.querySelectorAll('script,img').length};
  });
  check('response formatting preserves code and treats HTML as text', formatting.heading==='Summary' && formatting.bold==='Done' && formatting.items===2 && formatting.code.includes('<img') && formatting.unsafe===0,formatting);
  await forge.locator('.more summary').click();
  await forge.locator('#new').click();
  check('chat has no duplicate header', await forge.locator('.topbar').count() === 0);
  await page.waitForTimeout(1200);
  report.pill = await forge.locator('#modelPill').innerText();
  report.pillUsage = await forge.locator('#pillUsage').innerText();
  check('pill shows agent and model', /\/|—/.test(report.pill), report.pill);
  check('limits visible under pill', /Limits:|Local models|No account/.test(report.pillUsage), report.pillUsage);
  report.emptyState = await forge.locator('#messages').innerText();
  check('empty state explains the chat', /Demo mode|Ask about your code/.test(report.emptyState), report.emptyState.slice(0, 160));

  // The structural index is on by default: the backend builds it without a model,
  // and the topbar chip reports what it found.
  const graphApi = await fetch('http://127.0.0.1:3001/api/graph').then(r => r.json()).catch(e => ({ error: e.message }));
  report.graph = { files: graphApi.files, links: graphApi.links, ready: graphApi.ready, enabled: graphApi.enabled };
  check('structural index is enabled and ready', graphApi.enabled === true && graphApi.ready === true, JSON.stringify(report.graph));
  check('structural index covers the workspace', Number(graphApi.files) > 0, JSON.stringify(report.graph));
  await forge.waitForFunction(() => {
    const chip = document.getElementById('graphChip');
    return chip && !chip.hidden && /Index \d+ files · \d+ links/.test(chip.textContent);
  }, null, { timeout: 10000 }).catch(() => {});
  report.graphChip = await forge.evaluate(() => { const chip = document.getElementById('graphChip'); return chip ? { hidden: chip.hidden, text: chip.textContent, title: chip.title } : null; });
  check('topbar chip reports the index', report.graphChip && !report.graphChip.hidden && /Index \d+ files · \d+ links/.test(report.graphChip.text), JSON.stringify(report.graphChip));
  check('index tooltip explains where it came from', /Local structural index|Graphify|directories/i.test(report.graphChip?.title || ''), (report.graphChip?.title || '').slice(0, 200));

  // Open the model menu and inspect agents, availability and limits.
  await forge.evaluate(() => document.getElementById('modelPill').click());
  await page.waitForTimeout(300);
  check('model menu opens', await forge.locator('#modelMenu').isVisible());
  report.menuText = await forge.locator('#modelMenu').innerText();
  report.providerRows = await forge.locator('#modelMenu .menuProvider').count();
  check('menu lists agents with readiness and limits', report.providerRows >= 5 && /Ready/.test(report.menuText) && /Limits:|Unavailable/.test(report.menuText), `rows=${report.providerRows}`);
  check('unavailable agents are disabled', await forge.locator('#modelMenu .menuProvider:disabled').count() > 0);
  check('menu explains catalog access is not verified', /catalog|access depends/.test(report.menuText), report.menuText.slice(-160));
  await page.screenshot({ path: '/tmp/forge-qa/forge-menu.png' });
  await forge.evaluate(() => document.querySelector('#modelMenu .menuHead button').click());
  check('menu closes from its Close button', await forge.locator('#modelMenu').isHidden());

  // Select Demo the same way the menu does, then attach two files.
  await forge.evaluate(() => {
    const provider = document.getElementById('provider');
    provider.value = 'demo';
    provider.dispatchEvent(new Event('change', { bubbles: true }));
    const model = document.getElementById('model');
    model.value = 'demo';
    model.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForTimeout(200);
  check('demo selected', (await forge.locator('#modelPill').innerText()).includes('Demo'));
  report.effort = await forge.evaluate(() => {
    const select = document.getElementById('effort');
    return { hidden: select.hidden, options: [...select.options].map(o => o.value), value: select.value };
  });
  check('unsupported effort control stays hidden for demo', report.effort.hidden && report.effort.options.join(',') === '', JSON.stringify(report.effort));
  report.modes = await forge.evaluate(() => { const btns = [...document.querySelectorAll('#modeSwitch .seg-btn')]; return btns.length ? { options: btns.map(b => b.dataset.mode), value: btns.find(b => b.classList.contains('on'))?.dataset.mode } : null; });
  check('mode selector offers agent, ask, plan and auto', report.modes && report.modes.options.join(',') === 'agent,ask,plan,auto' && report.modes.value === 'agent', JSON.stringify(report.modes));

  await forge.evaluate(() => { document.querySelector('.more').open = true; });
  await page.waitForTimeout(150);
  check('conversation offers rename and delete controls', await forge.locator('#rename').isVisible() && await forge.locator('#remove').isVisible());
  await forge.evaluate(() => { document.querySelector('.more').open = false; });
  check('cancel control is hidden while idle', await forge.locator('#cancel').isHidden());

  // @ mention autocomplete lists workspace files and closes with Escape.
  await forge.locator('#prompt').fill('');
  await forge.locator('#prompt').pressSequentially('@he');
  await page.waitForTimeout(300);
  report.mentions = await forge.locator('#mentionMenu').innerText().catch(() => '');
  check('typing @ opens file suggestions', await forge.locator('#mentionMenu').isVisible() && /hello\.js/.test(report.mentions), report.mentions.slice(0, 120));
  await forge.locator('#prompt').press('Escape');
  check('Escape closes file suggestions', await forge.locator('#mentionMenu').isHidden());
  await forge.locator('#prompt').fill('');

  await forge.locator('#toggleAttach').click();
  await page.waitForTimeout(200);
  check('attach drawer opens', await forge.locator('#drawerAttach').isVisible());
  const picked = await forge.evaluate(() => {
    const select = document.getElementById('attachFiles');
    const options = [...select.options].slice(0, 2);
    for (const option of options) option.selected = true;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return options.length;
  });
  await page.waitForTimeout(200);
  report.attachLabel = await forge.locator('#toggleAttach').getAttribute('title');
  report.topChips = await forge.locator('#attachChipsTop .chip').count();
  check('attachment count and chips appear above composer', picked > 0 && report.attachLabel.includes(`(${picked})`) && report.topChips === picked, `${report.attachLabel} chips=${report.topChips} picked=${picked}`);
  await forge.locator('#toggleAttach').click();
  await page.screenshot({ path: '/tmp/forge-qa/forge-attach.png' });

  // Send with Ctrl+Enter and verify the inline review card.
  await forge.locator('#prompt').fill('Add a header comment to the demo note');
  await forge.locator('#prompt').press('Control+Enter');
  await forge.waitForFunction(() => document.querySelectorAll('#messages article').length >= 2, null, { timeout: 60000 });
  await page.waitForTimeout(800);
  report.assistantText = await forge.locator('#messages article.assistant').first().innerText();
  check('assistant reply rendered', /DEMO MODE/.test(report.assistantText), report.assistantText.slice(0, 160));
  report.inlineCards = await forge.locator('#messages article.assistant .card').count();
  check('proposal card rendered inline under the reply', report.inlineCards >= 1, `cards=${report.inlineCards}`);
  const firstCard = await forge.locator('#messages article.assistant .card').first().innerText();
  check('card names the file and offers labelled accept', firstCard.includes('demo-note.md') && await forge.locator('#messages article.assistant .card button[aria-label^="Accept"]').count() > 0, firstCard.slice(0, 120));
  report.reviewRows = await forge.locator('#proposals .row').count();
  report.reviewAcceptButtons = await forge.locator('#proposals button[aria-label^="Accept"]').count();
  check('review section indexes pending work without duplicating accept', report.reviewRows === 1 && report.reviewAcceptButtons === 0, `rows=${report.reviewRows} accepts=${report.reviewAcceptButtons}`);
  check('review section auto-opens for pending work', await forge.locator('#reviewTitle').evaluate(el => el.parentElement.open));
  check('successful response clears transient status', (await forge.locator('#status').innerText()).trim() === '');
  report.warnings = await forge.locator('#messages article.assistant .muted').allInnerTexts();
  await page.screenshot({ path: '/tmp/forge-qa/forge-chat.png' });

  // Accept the demo proposal and verify the write plus its checkpoint.
  await forge.locator('#messages article.assistant .card button[aria-label^="Accept"]').first().click();
  await page.waitForTimeout(800);
  const applied = await forge.locator('#messages article.assistant .card').first().innerText();
  report.appliedCard = applied;
  check('accept applies the proposal inline', /Applied/.test(applied), applied.slice(0, 120));
  check('usage drawer renders limits or an explicit empty explanation', await (async () => {
    await forge.evaluate(() => document.getElementById('toggleUsage').click());
    await page.waitForTimeout(250);
    const text = await forge.locator('#usage').innerText();
    await forge.evaluate(() => document.getElementById('toggleUsage').click());
    return text.trim().length > 0;
  })());
  const checkpointCount = await forge.locator('#checkpoints .card').count();
  check('accept records a checkpoint', checkpointCount >= 1, `checkpoints=${checkpointCount}`);
  const note = await fs.readFile(new URL('../workspace/demo-note.md', import.meta.url), 'utf8');
  check('accepted content is on disk', note.includes('Add a header comment to the demo note'));
  await page.screenshot({ path: '/tmp/forge-qa/forge-applied.png' });

  // Unavailable providers are refused before any request is made.
  await forge.evaluate(() => {
    const provider = document.getElementById('provider');
    provider.value = 'openai';
    provider.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('prompt').value = 'this must not send';
    document.getElementById('composer').requestSubmit();
  });
  await page.waitForTimeout(600);
  report.alert = await forge.locator('#alert').innerText();
  check('guard blocks unavailable provider with a visible alert', /isn't connected/.test(report.alert) && await forge.locator('#alert').isVisible(), report.alert);
  await page.screenshot({ path: '/tmp/forge-qa/forge-alert.png' });
}

if (forge) {
  for (const width of [320,420,900]) {
    const frameElement=await forge.frameElement();
    await frameElement.evaluate((el,width)=>{el.style.width=width+'px';el.style.height='400px';},width);
    await forge.evaluate(width => {
      document.documentElement.style.width=width+'px';
      document.body.style.width=width+'px';
      document.body.style.height='400px';
      const messages=document.getElementById('messages');
      for(let i=0;i<30;i++){const a=document.createElement('article');a.textContent='Layout verification: a long conversation remains independently scrollable.';messages.append(a);}
    },width);
    await forge.locator('#modelPill').click();
    await forge.getByRole('textbox',{name:'Search agents and models'}).press('ArrowDown');
    check('picker keyboard navigation at '+width,await forge.evaluate(()=>document.activeElement.tagName==='BUTTON'));
    await forge.locator('#modelMenu').press('Escape');
    check('picker restores focus at '+width,await forge.evaluate(()=>document.activeElement.id==='modelPill'));
    const geometry=await forge.evaluate(()=>{
      const c=document.getElementById('composer').getBoundingClientRect();
      return {bottom:c.bottom, height:c.height, overflow:document.body.scrollWidth>document.body.clientWidth};
    });
    check('composer bounded at '+width,geometry.bottom<=400 && geometry.height>60 && !geometry.overflow,geometry);
    await page.screenshot({path:'/tmp/forge-qa/layout-'+width+'.png'});
  }
}

report.allChecksPass = report.forge && Object.keys(report.checks).length > 0 && Object.values(report.checks).every(c => c.ok);
report.consoleErrors = errors.filter(e => !/favicon|WebSocket|ERR_|Failed to load resource/.test(e));
report.failedRequests = failedRequests;
await fs.writeFile('/tmp/forge-qa/report.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
await browser.close();

if (!report.allChecksPass || report.consoleErrors.length) process.exitCode = 1;
