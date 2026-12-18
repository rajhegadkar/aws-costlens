const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:4000';
const fs = require('fs');
fs.mkdirSync('sweep', { recursive: true });
const PAGES = ['overview','invoice','inventory','activity','services','serviceDetail','drilldown','regions','daily','ask','categories','compute','storage','databases','datatransfer','ai','departments','waste','forecast','executive','tags','accounts','anomalies','glossary','export','settings'];
const VIEWS = [
  { name: 'phone320', viewport: { width: 320, height: 568 }, dark: false, mobile: true },
  { name: 'mobile', viewport: { width: 390, height: 844 }, dark: false, mobile: true },
  { name: 'landscape', viewport: { width: 844, height: 390 }, dark: false, mobile: true },
  { name: 'tablet', viewport: { width: 768, height: 1024 }, dark: false, mobile: true },
  { name: 'tablet-landscape', viewport: { width: 1024, height: 768 }, dark: false, mobile: true },
  { name: 'laptop', viewport: { width: 1366, height: 768 }, dark: false },
  { name: 'desktop', viewport: { width: 1440, height: 900 }, dark: false },
  { name: 'dark', viewport: { width: 1280, height: 800 }, dark: true },
  { name: 'dark-mobile', viewport: { width: 390, height: 844 }, dark: true, mobile: true }
];
(async () => {
  const b = await chromium.launch();
  const report = [];
  for (const v of VIEWS) {
    const ctx = await b.newContext({ viewport: v.viewport, isMobile: !!v.mobile, hasTouch: !!v.mobile, colorScheme: v.dark ? 'dark' : 'light' });
    const p = await ctx.newPage();
    let cur = { page: 'login', errors: [], failed: [] };
    p.on('console', m => { if (m.type() === 'error') cur.errors.push(m.text().slice(0, 200)); });
    p.on('pageerror', e => cur.errors.push('PAGEERROR ' + e.message.slice(0, 200)));
    p.on('response', r => { if (r.status() >= 400 && r.url().includes('/api/')) cur.failed.push(r.status() + ' ' + r.url().replace(BASE + '', '')); });
    await p.goto(BASE + '/');
    await p.fill('input[type="text"]', 'admin');
    await p.fill('input[type="password"]', (process.env.QA_PASSWORD || ''));
    await p.keyboard.press('Enter');
    await p.waitForTimeout(2500);
    if (v.dark) { await p.evaluate(() => { try { localStorage.setItem('costlens_dark_mode','true'); } catch {} }); await p.reload(); await p.waitForTimeout(2000); }
    for (const pg of PAGES) {
      cur = { page: pg, errors: [], failed: [] };
      await p.goto(BASE + '/#' + pg);
      await p.waitForTimeout(1800);
      const m = await p.evaluate(() => {
        const de = document.documentElement;
        const overflowX = de.scrollWidth - de.clientWidth;
        const offenders = [];
        if (overflowX > 2) {
          for (const el of document.querySelectorAll('body *')) {
            const r = el.getBoundingClientRect();
            if (r.right > de.clientWidth + 2 && r.width > 0 && getComputedStyle(el).position !== 'fixed') {
              const scrollParent = el.closest('.overflow-x-auto, .overflow-auto, .overflow-hidden, .overflow-x-scroll');
              if (!scrollParent) offenders.push((el.tagName + '.' + (el.className?.baseVal ?? el.className ?? '')).slice(0, 90));
            }
            if (offenders.length > 5) break;
          }
        }
        const txt = document.body.innerText;
        const nanish = (txt.match(/\bNaN\b|undefined|\[object Object\]|Infinity/g) || []).slice(0, 5);
        const h1 = document.querySelector('h1')?.innerText || '';
        const errBox = /Failed to|temporarily unavailable|Something went wrong|Error/i.test(txt.slice(0, 3000)) ? txt.match(/.{0,60}(Failed to|temporarily unavailable|Something went wrong).{0,80}/i)?.[0] : null;
        return { overflowX, offenders, nanish, h1, errBox, len: txt.length };
      });
      await p.screenshot({ path: `sweep/${process.env.TAG||''}${v.name}-${pg}.png`, fullPage: v.name !== 'dark' });
      report.push({ view: v.name, ...cur, ...m });
    }
    await ctx.close();
  }
  fs.writeFileSync('sweep/report'+(process.env.TAG||'')+'.json', JSON.stringify(report, null, 1));
  await b.close();
})();
