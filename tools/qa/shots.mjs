// 발표용 화면 캡처 — 로컬 서버(배포와 같은 코드). 외부 AI 가 닿지 않는 환경이라
// 분류·물어보기 응답은 배포 사이트에서 실제로 받은 값/시연 값으로 대신 채운다(화면 표시 그대로).
import { chromium } from 'playwright-core';
const B = process.argv[3] || 'http://localhost:3000';
const OUT = process.argv[2];
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 2 });
const p = await ctx.newPage();
const shot = async (name, opt = {}) => { await p.waitForTimeout(350); await p.screenshot({ path: `${OUT}/${name}.png`, ...opt }); console.log('saved', name); };

// 1 홈
await p.goto(B + '/', { waitUntil: 'networkidle' });
await shot('01_home');

// 2 민원 쓰기 + 안내 창 (분류 응답: 시연 예시 9번 값, 「시연 값」 그대로)
await p.route('**/api/classify', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({
  stage: '차단후보', lexiconStage: '차단후보', aiStage: '차단후보', lexiconHits: [{ term: '가만안둔다' }],
  masked: '내일까지 처리 안 되면 ○○ 들고 찾아가서 가만 안 둔다. 제 번호는 ***입니다.', piiFound: ['휴대전화'],
  evidence: ['내일까지 처리 안 되면 ○○ 들고 찾아가서 가만 안 둔다.'], reason: '흉기 언급과 신체 위협',
  normalReason: '처리 기한에 대한 요구', softened: '내일까지 처리해 주시기 바랍니다.', summary: '내일까지 민원을 처리해 달라고 요구함(위협 표현 포함).',
  aiGenerated: true, provider: 'groq', model: 'llama', demo: false, basis: [], notices: [], safeTitle: '처리 기한 요구' }) }));
await p.goto(B + '/write', { waitUntil: 'networkidle' });
await shot('02_write');
await p.fill('#title', '처리 기한 요구');
await p.fill('#text', '내일까지 처리 안 되면 ○○ 들고 찾아가서 가만 안 둔다. 제 번호는 010-1234-5678입니다.');
await p.click('button[type=submit]');
await p.waitForSelector('#guide[open]');
await shot('03_guide');
await p.click('text=그대로 제출');
await p.waitForTimeout(800);
await shot('04_done');

// 3 담당자 현황판 — 시연 민원 9번
await p.goto(B + '/officer#SB-DEMO-009', { waitUntil: 'networkidle' });
await shot('05_officer');
await p.click('#confirm');
await p.waitForSelector('#esc-t');
await p.check('input[name=l2] >> nth=0'); await p.check('input[name=l2] >> nth=2'); await p.click('#esc2 button[type=submit]');
await p.waitForSelector('#esc3'); await p.check('#esc3-ok'); await p.click('#esc3 button[type=submit]');
await p.waitForSelector('#ob-demo');
const esc = await p.$('.esc');
await esc.scrollIntoViewIfNeeded();
await esc.screenshot({ path: `${OUT}/06_escalation.png` }); console.log('saved 06_escalation');

// 4 관리·감독
await p.goto(B + '/admin', { waitUntil: 'networkidle' });
await shot('07_admin');

// 5 물어보기 — 배포 사이트에서 받은 실제 답변 문구
await p.route('**/api/ask', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({
  ok: true, mode: 'ai', found: true, pii: [],
  answer: '악성 민원으로 확정되면 먼저 담당 공무원이 보호 절차를 진행합니다. 보호 단계에서는 심리·법률 상담·휴식·의료비 지원 등을 신청할 수 있고, 부서장이 즉시 휴식을 결정할 수 있어요. 그 다음 부서 관리자가 기관 차원에서 업무를 분리·일시 중단하고 갈등조정 창구로 넘기는 조치를 취합니다. 마지막으로 기관장이 형사처벌 대상 여부를 검토해 고발 여부를 결정합니다. 이 모든 과정은 사람에 의해 진행되고 시스템은 기록만 남깁니다.',
  sources: [{ id: 'S1', doc: '성북 안심 민원 필터 서비스 운영 기준 (기획안 발췌)', heading: '9. 차단후보 확정 이후 처리 단계 [팀 설계안]', excerpt: '확정된 뒤에는 이미 있는 법·조례의 담당자 보호 절차로 이어 준다.', url: '' }] }) }));
await p.goto(B + '/', { waitUntil: 'networkidle' });
await p.click('#ask-fab');
await p.click('.ask .ask__chip >> text=악성 민원으로');
await p.waitForSelector('.ask__srcs');
await shot('08_ask');

// 6 서비스 소개 9장
await p.goto(B + '/about#after', { waitUntil: 'networkidle' });
await shot('09_about_after');
await b.close();
