// 로컬 서버를 Chrome 으로 열어 접근성(axe)·콘솔 오류·가로 넘침·응답 헤더를 점검한다
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';

const BASE = process.argv[2] || 'http://localhost:3000';
const PAGES = ['/', '/write', '/my', '/my#SB-DEMO-002', '/officer', '/admin', '/about', '/nope-404'];
const axe = readFileSync(new URL('./node_modules/axe-core/axe.min.js', import.meta.url), 'utf8');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const out = [];
for (const vp of [{ w: 1280, h: 800, n: 'PC' }, { w: 390, h: 844, n: '모바일' }]) {
  const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, bypassCSP: true });
  for (const p of PAGES) {
    const page = await ctx.newPage();
    const errs = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 160)); });
    page.on('pageerror', (e) => errs.push('pageerror: ' + e.message.slice(0, 160)));
    const resp = await page.goto(BASE + p, { waitUntil: 'networkidle' });
    await page.waitForTimeout(400);
    // 챗봇 열어서도 검사
    const fab = await page.$('#ask-fab');
    if (fab && p === '/') await fab.click();
    await page.addScriptTag({ content: axe });
    const r = await page.evaluate(async () => {
      const res = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] });
      return {
        violations: res.violations.map((v) => `${v.impact} ${v.id} (${v.nodes.length}) ${v.nodes[0]?.target}`),
        overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        title: document.title,
        desc: !!document.querySelector('meta[name=description]'),
        icon: !!document.querySelector('link[rel~=icon]'),
      };
    });
    const h = (await page.request.get(BASE + p)).headers();
    out.push({ vp: vp.n, p, status: resp.status(), ...r, errs, headers: { csp: !!h['content-security-policy'], xcto: h['x-content-type-options'] || null, cache: h['cache-control'] || null } });
    await page.close();
  }
  await ctx.close();
}
await browser.close();
for (const o of out) console.log(JSON.stringify(o));
