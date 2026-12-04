// 핵심 규칙 자동 시험 — `npm test` (Node 20+ 기본 test runner, 추가 패키지 없음)
// AI 키가 없는 상태에서 돌린다: 키가 없어도 서비스 원칙(접수 보장·근거 검증·개인정보 가림)이 지켜지는지 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';

for (const k of ['CLAUDE_API_KEY', 'CLAUDE_', 'GROQ_API_KEY', 'groq', 'GEMINI_API_KEY', 'gemini']) delete process.env[k];

const { maskPII } = await import('../api/_lib/mask.js');
const { checkLexicon, composeJamo } = await import('../api/_lib/lexicon.js');
const { readEnv } = await import('../api/_lib/env.js');
const { rateLimit } = await import('../api/_lib/limit.js');
const { readJson } = await import('../api/_lib/http.js');
const { checkBasis } = await import('../api/classify.js');
const classify = (await import('../api/classify.js')).default;
const ask = (await import('../api/ask.js')).default;
const { _search } = await import('../api/ask.js');

// 가짜 요청·응답
function mkReq(body, { method = 'POST', ip = '10.0.0.1' } = {}) {
  const r = Readable.from([Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]);
  r.method = method; r.headers = { 'x-forwarded-for': ip }; r.url = '/';
  return r;
}
function mkRes() {
  const res = { statusCode: 200, headers: {}, body: '' };
  res.setHeader = (k, v) => { res.headers[k.toLowerCase()] = v; };
  res.end = (b) => { res.body = String(b ?? ''); };
  res.json = () => JSON.parse(res.body);
  return res;
}

test('개인정보 가림: 휴대전화·이메일·이름', () => {
  const { masked, found } = maskPII('저는 홍길동입니다. 010-1234-5678, a@b.com 으로 연락 주세요');
  assert.ok(!masked.includes('010-1234-5678'));
  assert.ok(!masked.includes('a@b.com'));
  assert.ok(!masked.includes('홍길동'));
  assert.ok(found.includes('휴대전화') && found.includes('이메일') && found.includes('이름'));
});

test('1차 표현 목록: 정상 글은 정상, 띄어 쓴 위협 표현도 찾음', () => {
  assert.equal(checkLexicon('성북동 골목 가로등이 꺼져 있어 위험합니다. 고쳐 주세요.').stage, '정상');
  assert.notEqual(checkLexicon('내일까지 안 되면 찾아가서 가 만 안 둔 다').stage, '정상');
  assert.equal(composeJamo('ㄱㅏ'), '가');
});

test('키 이름 별칭: 표준 이름이 없으면 등록된 다른 이름을 읽고, 값은 내보내지 않음', () => {
  process.env.groq = 'x-test';
  const r = readEnv('GROQ_API_KEY');
  assert.equal(r.from, 'groq');
  assert.equal(r.value, 'x-test');
  delete process.env.groq;
  assert.equal(readEnv('GROQ_API_KEY').from, null);
});

test('근거 검증: 답변참고문서 후보에 없는 번호는 버림', () => {
  const { valid, dropped } = checkBasis(['B1', 'B9', 'X']);
  assert.equal(valid.length, 1);
  assert.deepEqual(dropped.sort(), ['B9', 'X']);
});

test('AI 없이도 접수: 차단후보로 올리지 않고 시연 값으로 응답', async () => {
  const res = mkRes();
  await classify(mkReq({ text: '내일까지 처리 안 되면 찾아가서 가만 안 둔다.', title: '처리 요청' }, { ip: '10.0.0.2' }), res);
  assert.equal(res.statusCode, 200);
  const j = res.json();
  assert.equal(j.demo, true);
  assert.notEqual(j.stage, '차단후보'); // 안내 창은 1·2차가 모두 차단후보일 때만
});

test('물어보기: 질문 주제별 주 근거 문서를 먼저 찾음', () => {
  const r = _search('악성 민원으로 확정되면 그다음엔 어디까지 가나요?');
  assert.ok(r.topics.includes('Q11'));
  assert.ok(r.hits.slice(0, 4).some((h) => h.c.heading.includes('확정 이후')));
  const p = _search('제 개인정보는 어떻게 처리되나요?');
  assert.ok(p.hits.slice(0, 3).some((h) => h.c.title.includes('개인정보')));
});

test('물어보기: 관련 없는 질문은 지어내지 않고 「찾지 못했어요」', async () => {
  const res = mkRes();
  await ask(mkReq({ q: '오늘 날씨 어때요' }, { ip: '10.0.0.3' }), res);
  const j = res.json();
  assert.equal(j.mode, 'none');
  assert.equal(j.sources.length, 0);
});

test('물어보기: AI 가 없으면 원문 조각을 그대로 보여 주고, 개인정보는 가림', async () => {
  const res = mkRes();
  await ask(mkReq({ q: '소명 기한은 며칠인가요? 제 번호 010-2222-3333' }, { ip: '10.0.0.4' }), res);
  const j = res.json();
  assert.equal(j.mode, 'search');
  assert.ok(j.sources.length > 0);
  assert.ok(!j.q.includes('010-2222-3333'));
});

test('요청 횟수 제한: 한도를 넘으면 막고 다시 시도할 시간을 알려 줌', () => {
  const req = mkReq({}, { ip: '10.9.9.9' });
  const opt = { limit: 3, windowMs: 60_000 };
  for (let i = 0; i < 3; i++) assert.equal(rateLimit(req, 't', opt).ok, true);
  const r = rateLimit(req, 't', opt);
  assert.equal(r.ok, false);
  assert.ok(r.retryAfter > 0);
});

test('물어보기 API: 1분 20회를 넘으면 429', async () => {
  let last;
  for (let i = 0; i < 21; i++) { last = mkRes(); await ask(mkReq({ q: '처리 기한' }, { ip: '10.7.7.7' }), last); }
  assert.equal(last.statusCode, 429);
  assert.ok(last.headers['retry-after']);
});

test('요청 본문 64KB 초과는 거절', async () => {
  const body = await readJson(mkReq('x'.repeat(70 * 1024)));
  assert.equal(body.__tooLarge, true);
});

test('물어보기: 중간답변·처리기간 연장 질문은 운영 기준 10장을 찾음', () => {
  const r = _search('처리가 늦어지면 중간답변을 받을 수 있나요? 연장은 몇 번 되나요');
  assert.ok(r.topics.includes('Q12'));
  assert.ok(r.hits.slice(0, 4).some((h) => h.c.heading.includes('중간답변')));
});

test('화면 HTML: 모든 표의 행 칸 수가 머리글 칸 수와 같음', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  for (const f of readdirSync('public').filter((x) => x.endsWith('.html'))) {
    const s = readFileSync(`public/${f}`, 'utf8');
    for (const t of s.match(/<table>[\s\S]*?<\/table>/g) || []) {
      const head = (t.match(/<th scope="col">/g) || []).length;
      if (!head) continue;
      for (const r of t.match(/<tr><th scope="row">[\s\S]*?<\/tr>/g) || []) {
        assert.equal(1 + (r.match(/<td/g) || []).length, head, `${f}: ${r.slice(0, 60)}`);
      }
    }
  }
});

test('시연용 실제 사례: 16건, 개인정보(전화·주민번호·이메일) 없음, 사진 처리 코드', async () => {
  const { REAL_CASES } = await import('../public/assets/real-cases.js');
  assert.equal(REAL_CASES.length, 16);
  for (const c of REAL_CASES) {
    assert.match(c.no, /^2026\d{4}-\d{5}$/);
    assert.ok(c.body.length > 50 && c.body.length < 600, c.no);
    assert.doesNotMatch(c.body + c.title, /0\d{1,2}-\d{3,4}-\d{4}|\d{6}-\d{7}|@[a-z]/i, c.no);
    assert.ok(new Date(c.interim.replace(' ', 'T')) > new Date(c.at.replace(' ', 'T')), c.no);
  }
  const { readFileSync } = await import('node:fs');
  const js = readFileSync('public/assets/citizen.js', 'utf8');
  assert.match(js, /MAX_PHOTOS = 3/);
  assert.match(js, /toDataURL\('image\/jpeg'/); // 다시 그려 EXIF(촬영 위치) 제거
  assert.doesNotMatch(js.slice(js.indexOf("api('/api/classify'"), js.indexOf("api('/api/classify'") + 120), /photos/); // 사진은 AI 로 보내지 않음
});

test('결합 규칙: AI 단계가 응답의 stage(결합 결과)를 덮어쓰지 않는다', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync('api/classify.js', 'utf8');
  assert.match(src, /const \{ basisIds, basisNote: note, stage: _aiStage, \.\.\.rest \} = ai\.json;/);
  assert.ok(src.indexOf('...body,') > src.indexOf('stage,\n    lexiconStage'), '응답 순서 확인');
});

test('실측 데이터: 16건 × 3회, 팀 검토 단계·재검 4건, 대표 회차가 회차 결과에 포함', async () => {
  const { REAL_REVIEW } = await import('../public/assets/real-review.js');
  const { REAL_CASES } = await import('../public/assets/real-cases.js');
  const S = ['정상', '검토필요', '차단후보'];
  assert.equal(REAL_REVIEW.length, 16);
  for (const r of REAL_REVIEW) {
    assert.ok(REAL_CASES.find((c) => c.no === r.no), r.no);
    assert.equal(r.runs.length, 3, r.no);
    for (const [lex, ai, st] of r.runs) {
      assert.ok(S.includes(lex) && S.includes(st) && (ai === null || S.includes(ai)), r.no);
      assert.equal(st, ai === null ? (lex === '정상' ? '정상' : '검토필요') : (ai === lex ? lex : '검토필요'), `결합 규칙 ${r.no}`);
    }
    assert.ok(r.runs.some((x) => x[2] === r.rep.stage), `대표 회차 ${r.no}`);
    assert.ok(S.includes(r.review.stage) && r.review.reason, r.no);
  }
  assert.equal(REAL_REVIEW.filter((r) => r.review.stage !== r.rep.stage).length, 4);
});
