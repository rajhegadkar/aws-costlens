const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:4000';
const fs = require('fs');
const PAGES = ['overview','invoice','inventory','activity','services','drilldown','regions','daily','ask','categories','compute','departments','waste','forecast','executive','tags','accounts','anomalies','glossary','export','settings'];
const SKIP = /log ?out|live aws|remove key|delete|connect & test|replace key|sign in|print|save as pdf/i;
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
  const p = await ctx.newPage();
  p.on('dialog', d => d.dismiss().catch(()=>{}));
  const results = [];
  let cur = null;
  p.on('pageerror', e => cur && cur.errs.push('PAGEERROR ' + e.message.slice(0, 160)));
  p.on('console', m => { if (cur && m.type() === 'error' && !/Failed to load resource/.test(m.text())) cur.errs.push(m.text().slice(0, 160)); });
  p.on('response', r => { if (cur && r.url().includes('/api/') && r.status() >= 400) cur.errs.push(`HTTP ${r.status()} ${r.request().method()} ${r.url().replace(BASE + '','')}`); });
  p.on('download', d => { if (cur) cur.downloads.push(d.suggestedFilename()); });
  await p.goto(BASE + '/');
  await p.fill('input[type="text"]', 'admin'); await p.fill('input[type="password"]', (process.env.QA_PASSWORD || '')); await p.keyboard.press('Enter');
  await p.waitForTimeout(2500);
  for (const pg of PAGES) {
    await p.goto(BASE + '/#' + pg); await p.waitForTimeout(1500);
    const labels = await p.$$eval('main button', bs => bs.filter(b => b.offsetParent !== null && !b.disabled).map((b, i) => ({ i, t: (b.innerText || b.getAttribute('aria-label') || b.title || '').trim().replace(/\s+/g, ' ').slice(0, 50) })));
    for (const { i, t } of labels.slice(0, 40)) {
      if (SKIP.test(t)) continue;
      cur = { page: pg, button: t || `#${i}`, errs: [], downloads: [] };
      try {
        await p.goto(BASE + '/#' + pg); await p.waitForTimeout(900);
        const btns = await p.$$('main button');
        const visible = [];
        for (const bt of btns) if (await bt.isVisible() && await bt.isEnabled()) visible.push(bt);
        if (!visible[i]) { continue; }
        await visible[i].scrollIntoViewIfNeeded().catch(()=>{}); await visible[i].click({ timeout: 4000, force: true });
        await p.waitForTimeout(1300);
        const crashed = await p.evaluate(() => /Something went wrong|Unexpected Application Error/i.test(document.body.innerText));
        if (crashed) cur.errs.push('UI CRASH (error boundary)');
      } catch (e) { cur.errs.push('CLICK FAIL ' + e.message.split('\n')[0].slice(0, 100)); }
      results.push(cur);
    }
  }
  fs.writeFileSync('sweep-monkey.json', JSON.stringify(results, null, 1));
  const bad = results.filter(r => r.errs.length);
  console.log('buttons clicked:', results.length, 'with problems:', bad.length);
  for (const r of bad) console.log(`[${r.page}] "${r.button}" ->`, r.errs.slice(0, 3).join(' | '));
  console.log('downloads:', results.filter(r => r.downloads.length).map(r => `${r.page}:${r.downloads}`).join(', '));
  await b.close();
})();
