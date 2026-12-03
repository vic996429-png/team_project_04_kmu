import { chromium } from 'playwright-core';
const B = process.argv[2] || 'http://localhost:3000';
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
const p = await ctx.newPage();
const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !/404/.test(m.text())) errs.push(m.text()); });
const step = (s) => console.log('✓', s);
// 1 민원 쓰기
await p.goto(B + '/write', { waitUntil: 'networkidle' });
await p.fill('#title', '처리 기한 요구');
await p.fill('#text', '내일까지 처리 안 되면 찾아가서 가만 안 둔다. 제 번호 010-1111-2222');
await p.click('button[type=submit]');
await p.waitForTimeout(1500);
const done = await p.textContent('body');
if (!/접수번호/.test(done)) throw new Error('접수 화면이 안 나옴');
const id = (await p.textContent('#done-id')).trim(); step('민원 접수 ' + id);
// 2 현황판: 그 민원을 차단후보로 확정(단계 변경 폼)
await p.goto(B + '/officer#' + id, { waitUntil: 'networkidle' });
await p.click('#change');
await p.check('input[name=stage][value=차단후보]');
await p.click('#change-form button[type=submit]');
await p.waitForSelector('#esc-t'); step('확정 이후 처리 단계 표시');
await p.check('input[name=l2] >> nth=0'); await p.click('#esc2 button[type=submit]'); await p.waitForSelector('#esc3'); step('2단계 기록');
await p.check('#esc3-ok'); await p.click('#esc3 button[type=submit]'); await p.waitForSelector('#ob-demo'); step('3단계 기록, 4단계 잠금 확인');
await p.click('#ob-demo'); await p.waitForSelector('#esc4');
await p.selectOption('#esc4-type', { index: 1 }); await p.check('#esc4-ok1'); await p.check('#esc4-ok2'); await p.click('#esc4 button[type=submit]');
await p.waitForTimeout(300); step('4단계 기록');
await p.click('#bundle summary');
const txt = await p.textContent('#bundle-text');
if (/010-1111-2222/.test(txt)) throw new Error('근거 묶음에 전화번호 노출');
const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#bundle-dl')]); step('근거 묶음 내려받기 ' + dl.suggestedFilename());
// 3 관리·감독: 이력에 단계 기록, 연결 상태
await p.goto(B + '/admin', { waitUntil: 'networkidle' });
const adm = await p.textContent('body');
if (!/처리 단계 4/.test(adm)) throw new Error('판단 이력에 단계 기록 없음');
await p.click('.admin__side > summary'); await p.waitForSelector('#conn li .conn__dot'); step('관리·감독 이력·연결 상태');
// 4 물어보기
await p.click('#ask-fab'); await p.fill('#ask-input', '처리 기한은 며칠인가요?'); await p.press('#ask-input', 'Enter');
await p.waitForSelector('.ask__srcs', { timeout: 10000 }); step('물어보기 답변·근거 문서');
// 5 404
const r = await p.goto(B + '/없는화면'); if (r.status() !== 404 || !/찾는 화면이 없어요/.test(await p.textContent('h1'))) throw new Error('404'); step('404 화면');
console.log(errs.length ? 'ERRORS: ' + errs.join(' | ') : '콘솔 오류 0');
await b.close();
