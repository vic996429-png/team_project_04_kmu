// 두 사람(서로 다른 브라우저) — 민원인 A 가 접수하면 담당자 B 화면에 보이고, B 의 처리가 A 의 「내 민원」에 반영되는지
import { chromium } from 'playwright-core';
const B = process.argv[2] || 'http://localhost:3170';
const br = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const A = await (await br.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
const O = await (await br.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
const errs = []; for (const p of [A, O]) { p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load|404/.test(m.text())) errs.push(m.text()); }); }
const ok = (m) => console.log('✓', m); const fail = (m) => { throw new Error(m); };

await A.goto(B + '/write', { waitUntil: 'networkidle' });
const mode = await A.textContent('#store-mode').catch(() => '');
if (!/공유 저장소 연결됨/.test(mode)) fail('저장 방식 표시: ' + mode);
ok('저장 방식 표시: ' + mode.slice(0, 20));
await A.fill('#title', '공유 시험 민원');
await A.fill('#text', '골목 가로등이 꺼져 있어요. 확인 부탁드립니다.');
await A.setInputFiles('#photo-input', ['/tmp/test2.png']);
await A.waitForFunction(() => document.querySelectorAll('#photo-list li').length === 1);
await A.click('button[type=submit]');
await A.waitForSelector('#done:not([hidden])', { timeout: 20000 });
const id = (await A.textContent('#done-id')).trim();
ok('A 접수 ' + id);

await O.goto(B + '/officer#' + id, { waitUntil: 'networkidle' });
await O.waitForSelector(`#list [data-id="${id}"]`, { timeout: 10000 });
ok('B(다른 브라우저) 담당자 목록에 A 의 민원이 보임');
await O.click('#reveal-photo');
await O.waitForFunction(() => { const i = document.querySelector('#detail .photo__list img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 10000 });
const src = await O.locator('#detail .photo__list img').first().getAttribute('src');
if (!src.startsWith('/api/photo')) fail('B 사진은 서버에서: ' + src.slice(0, 30));
ok('B 는 서버에 저장된 사진을 봄');

// B 가 최종 답변 → A 화면에 반영
await O.fill('#ftext', '1. 가로등을 교체했습니다. (시험)');
await O.click('#final-form button[type=submit]');
await O.waitForTimeout(1500);
await A.goto(B + '/my#' + id, { waitUntil: 'networkidle' });
await A.waitForFunction(() => /완료\(답변\)/.test(document.querySelector('#detail')?.innerText || ''), null, { timeout: 10000 });
if (!(await A.locator('#my-rows tr').filter({ hasText: id }).count())) fail('A 내 민원 목록');
ok('A 「내 민원」에 B 의 최종 답변이 반영(완료(답변))');
const bMine = await O.evaluate(async (x) => { await import('/assets/store.js'); return null; }, id);
await O.goto(B + '/my', { waitUntil: 'networkidle' });
if (await O.locator('#my-rows tr').filter({ hasText: id }).count()) fail('B 의 내 민원에 A 글이 보이면 안 됨');
ok('B 의 「내 민원」에는 A 글이 없음(내 글은 브라우저별)');

// 이력 사슬
await O.goto(B + '/admin', { waitUntil: 'networkidle' });
const chain = await O.evaluate(async () => { const m = await import('/assets/store.js'); return m.verifyLog(); });
if (!chain.ok) fail('이력 사슬 ' + JSON.stringify(chain));
ok('공유 판단 이력 지문 사슬 검증 통과');
// 코드 없이 초기화 → 거절
await O.evaluate(() => { document.querySelector('.admin__side').open = true; });
await O.fill('#reset-code', '0000');
O.once('dialog', (d) => d.accept());
await O.click('#reset');
await O.waitForTimeout(1500);
const still = await O.evaluate((x) => !!JSON.parse(localStorage.getItem('sbf.complaints')).find((c) => c.id === x), id);
if (!still) fail('틀린 코드로 초기화되면 안 됨');
ok('틀린 초기화 코드 → 되돌리지 않음');
console.log('콘솔 오류', errs.length, errs.slice(0, 3));
await br.close();
