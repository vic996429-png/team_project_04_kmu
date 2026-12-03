// POST /api/ask  { q }  → 「물어보기」 안내 챗봇
// 답은 docs/답변참고문서 의 내용으로만 한다(문서검토_결과 3장의 질문별 근거표를 따른다).
// 흐름: 개인정보 가림 → 문서 조각 검색(글자 2개 묶음 점수) → AI 가 조각 번호를 인용해 답 → 서버가 없는 번호를 버림
// AI 가 모두 실패하면 검색된 원문 조각을 그대로 보여 준다(지어낸 답을 하지 않는다).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { maskPII } from './_lib/mask.js';
import { callAI } from './_lib/ai.js';
import { readJson, reject, send } from './_lib/http.js';
import { LIMITS, rateLimit } from './_lib/limit.js';

const DIR = path.join(process.cwd(), 'docs', '답변참고문서');
const PLAN = '성북 안심 민원 필터 서비스 운영 기준기획안 발췌 (1).md';
// 작업 기록 문서는 답변에 쓰지 않는다(문서검토_결과 0장: 작업 메모가 답에 섞이는 것을 막음)
const SKIP = ['문서검토_결과 (1).md'];
const MAX_Q = 300;
const CONTACT = '성북구청 감사담당관 02-2241-4901';

// 예상 질문 10개 → 주 근거 문서(문서검토_결과 3장 표). 질문이 이 주제에 걸리면 해당 문서 조각에 가산점
const QMAP = [
  { id: 'Q1', kw: ['차단후보', '차단', '왜', '표시', '걸렸', '걸려'], docs: [PLAN, '서울특별시 성북구 민원업무담당 공무원 등의 보호 및 지원에 관한 조례.md'] },
  { id: 'Q2', kw: ['그대로', '제출', '기한', '처리기간', '처리 기간', '며칠', '7일', '접수'], docs: [PLAN, '성북구청 구청장에게 바란다 이용 안내.md', '민원 처리에 관한 법률발췌.md', '민원 처리에 관한 법률 시행령발췌.md'] },
  { id: 'Q3', kw: ['비판', '불만', '항의', '강하게', '쓴소리'], docs: [PLAN, '반복·특이민원 공무원 개인이 아닌 기관이 책임지고 대응한다행정안전부·국민권익위원회 보도자료.md', '서울특별시 성북구 지능정보화 기본 조례발췌.md'] },
  { id: 'Q4', kw: ['개인정보', '이름', '전화', '주소', '저장', '가림', '***'], docs: [PLAN, '개인정보 보호법발췌.md', '민원 처리에 관한 법률발췌.md', '공공부문 인공지능 윤리기준행정안전부.md'] },
  { id: 'Q5', kw: ['고지', '알려', 'AI를 쓴', 'AI 사용', '인공지능', '표시'], docs: ['인공지능 발전과 신뢰 기반 조성 등에 관한 기본법발췌.md', '인공지능 발전과 신뢰 기반 조성 등에 관한 기본법 시행령발췌.md', PLAN, '공공부문 인공지능 윤리기준행정안전부.md'] },
  { id: 'Q6', kw: ['이의', '소명', '억울', '다시 검토', '재검토'], docs: [PLAN, '공공부문 인공지능 윤리기준행정안전부.md'] },
  { id: 'Q7', kw: ['순화본', '원문', '요약', '원문 보기'], docs: [PLAN, '공공부문 인공지능 윤리기준행정안전부.md'] },
  { id: 'Q8', kw: ['변경', '바꾸', '기록', '이력', '확정'], docs: [PLAN, '공공부문 인공지능 윤리기준행정안전부.md'] },
  { id: 'Q9', kw: ['공무원', '보호', '담당자 보호', '폭언', '악성'], docs: ['서울특별시 성북구 민원업무담당 공무원 등의 보호 및 지원에 관한 조례.md', '민원 처리에 관한 법률발췌.md', '민원 처리에 관한 법률 시행령발췌.md', '반복·특이민원 공무원 개인이 아닌 기관이 책임지고 대응한다행정안전부·국민권익위원회 보도자료.md'] },
  { id: 'Q11', kw: ['악성', '고발', '고소', '어디까지', '확정 이후', '확정되면', '확정된 뒤', '그다음', '보호 지원', '수사'], docs: [PLAN, '서울특별시 성북구 민원업무담당 공무원 등의 보호 및 지원에 관한 조례.md', '민원 처리에 관한 법률 시행령발췌.md'] },
  { id: 'Q12', kw: ['중간답변', '중간 답변', '연장', '진행 상황', '진행상황', '언제 답변', '예정일', '자동', '내 민원', '처리 과정'], docs: [PLAN, '민원 처리에 관한 법률 시행령발췌.md', '성북구청 구청장에게 바란다 이용 안내.md'] },
  { id: 'Q10', kw: ['중단', '멈추', '오류', '오작동', '잘못', '수동'], docs: [PLAN, '공공부문 인공지능 윤리기준행정안전부.md'] },
];

// ── 문서 조각 만들기(서버 인스턴스가 살아 있는 동안 1번만) ─────────
let INDEX = null;
const clean = (s) => s.replace(/\*\*/g, '').replace(/\\(?=[.)\]])/g, '').replace(/<[^>]+>/g, '');

function grams(s) {
  const t = String(s).toLowerCase().replace(/[^0-9a-z가-힣]+/g, ' ');
  const out = new Map();
  for (const w of t.split(' ').filter(Boolean)) {
    if (w.length === 1) { out.set(w, (out.get(w) || 0) + 1); continue; }
    for (let i = 0; i < w.length - 1; i++) { const g = w.slice(i, i + 2); out.set(g, (out.get(g) || 0) + 1); }
  }
  return out;
}

function titleOf(raw, file) {
  return clean((raw.match(/^#\s+(.+)$/m) || [, file.replace(/\.md$/, '')])[1].trim());
}

function urlOf(raw) {
  const m = raw.match(/^\|\s*(?:원문|URL)[^|]*\|\s*(https?:\/\/[^\s|]+)/m);
  return m ? m[1] : '';
}

function buildIndex() {
  let files = [];
  try { files = readdirSync(DIR).filter((f) => f.endsWith('.md') && !SKIP.includes(f)); } catch { files = []; }
  const chunks = [];
  for (const file of files) {
    const raw = readFileSync(path.join(DIR, file), 'utf8');
    const title = titleOf(raw, file);
    const url = urlOf(raw);
    const lines = raw.split(/\r?\n/);
    const trail = [];
    let buf = [];
    const flush = () => {
      const text = clean(buf.join('\n')).replace(/\n{3,}/g, '\n\n').trim();
      buf = [];
      if (text.replace(/[|\-\s]/g, '').length < 20) return;
      if (trail.some((t) => t && /질문별|쓰임/.test(t))) return;
      const heading = trail.filter(Boolean).join(' › ') || title;
      // 긴 절은 900자 안팎으로 나눈다
      for (let i = 0; i < text.length; i += 850) {
        const part = text.slice(i, i + 900);
        chunks.push({ file, title, url, heading, text: part, g: grams(`${heading} ${heading} ${part}`) });
      }
    };
    for (const l of lines) {
      const h = l.match(/^(#{2,6})\s+(.+)$/);
      if (h) {
        flush();
        const lv = h[1].length - 2;
        trail.length = lv;
        trail[lv] = clean(h[2]).trim();
        continue;
      }
      // 작업 메모(「쓰임:」, 「답하는 질문」 줄)는 답에 섞이지 않게 뺀다
      if (/^>\s*\*\*쓰임|답하는 질문|^-\s*\*\*Q\d+/.test(l)) continue;
      buf.push(l);
    }
    flush();
  }
  // 글자 묶음이 얼마나 드문지(드물수록 무게가 큼)
  const df = new Map();
  for (const c of chunks) for (const g of c.g.keys()) df.set(g, (df.get(g) || 0) + 1);
  const N = chunks.length || 1;
  const idf = (g) => Math.log(1 + N / (df.get(g) || N));
  for (const c of chunks) {
    let n = 0;
    for (const [g, tf] of c.g) n += (tf * idf(g)) ** 2;
    c.norm = Math.sqrt(n) || 1;
  }
  return { chunks, idf };
}

function search(q, k = 6) {
  INDEX ||= buildIndex();
  const { chunks, idf } = INDEX;
  const qg = grams(q);
  const topics = QMAP.filter((t) => t.kw.some((w) => q.includes(w)));
  const boostDocs = new Set(topics.flatMap((t) => t.docs));
  let qn = 0;
  for (const [g, tf] of qg) qn += (tf * idf(g)) ** 2;
  qn = Math.sqrt(qn) || 1;
  const scored = chunks.map((c) => {
    let dot = 0;
    for (const [g, tf] of qg) { const ct = c.g.get(g); if (ct) dot += tf * ct * idf(g) ** 2; }
    let s = dot / (qn * c.norm);
    if (boostDocs.has(c.file)) s *= 1.35;
    if (c.file === PLAN) s *= 1.1; // 서비스 작동 방식의 주 근거(문서검토_결과 3장)
    return { c, s };
  }).sort((a, b) => b.s - a.s);
  // 같은 문서가 한꺼번에 몰리지 않게 문서당 최대 3조각
  const per = new Map();
  const out = [];
  for (const x of scored) {
    if (out.length >= k) break;
    const n = per.get(x.c.file) || 0;
    if (n >= 3) continue;
    per.set(x.c.file, n + 1);
    out.push(x);
  }
  return { hits: out, topics: topics.map((t) => t.id) };
}

const SYSTEM = `너는 「성북 안심 민원 필터」 시제품의 안내 도우미다. 민원인·담당 공무원·관리자의 질문에 답한다.
규칙:
1. 아래 [참고 조각]에 적힌 내용으로만 답한다. 조각에 없는 법령·숫자·절차를 지어내지 않는다.
2. 조각으로 답할 수 없으면 found 를 false 로 하고 answer 에 「참고 문서에서 찾지 못했어요」라고 쓴다.
3. 「[팀 설계안]」 값(예: 소명 기한 7일)은 「시제품 기준」이라고 밝히고 법으로 정해진 것처럼 말하지 않는다.
4. 이 서비스는 접수 거부·삭제·자동 종료·민원인 추적을 하지 않는다. 최종 결정은 담당 공무원이 한다. 이와 다르게 말하지 않는다.
5. 쉬운 말로 2~5문장, 존댓말(해요체)로 쓴다. 법령은 「법 이름 제○조」처럼 짧게 밝힌다.
6. 개별 민원의 결과를 대신 판정하거나 법률 자문을 하지 않는다.
출력은 아래 JSON 하나만 쓴다.
{"found": true, "answer": "답", "sources": ["답에 실제로 쓴 조각 번호, 예: S1"]}`;

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'POST 로 보내 주세요' });
  const rl = rateLimit(req, 'ask', LIMITS.ask);
  if (!rl.ok) return reject(res, 429, `질문이 너무 잦아요. ${rl.retryAfter}초 뒤 다시 물어봐 주세요.`, { retryAfter: rl.retryAfter });
  const body = await readJson(req);
  if (body.__tooLarge) return reject(res, 413, '보낸 내용이 너무 커요.');
  const raw = String(body.q || '').trim().slice(0, MAX_Q);
  if (!raw) return send(res, 400, { ok: false, error: '질문을 적어 주세요' });
  const { masked, found: pii } = maskPII(raw);
  const { hits, topics } = search(masked);
  const top = hits.filter((h) => h.s > 0.04);
  const pack = (h, i) => ({ id: `S${i + 1}`, doc: h.c.title, heading: h.c.heading, excerpt: h.c.text.slice(0, 600), url: h.c.url });
  const all = top.map(pack);

  if (!top.length) {
    return send(res, 200, { ok: true, mode: 'none', q: masked, pii, topics, answer: `참고 문서에서 관련 내용을 찾지 못했어요. 이 서비스 이용 방법이나 민원 처리 기준을 물어봐 주세요. 그 밖의 문의는 ${CONTACT}로 해 주세요.`, sources: [] });
  }

  const ctx = top.map((h, i) => `[S${i + 1}] 「${h.c.title}」 ${h.c.heading}\n${h.c.text}`).join('\n\n');
  const ai = await callAI(SYSTEM, `[참고 조각]\n${ctx}\n\n[질문]\n${masked}`, (j) => {
    if (typeof j.answer !== 'string' || !j.answer.trim()) throw new Error('answer 없음');
    return j;
  });

  if (ai.ok) {
    const ids = new Set(all.map((s) => s.id));
    const used = (Array.isArray(ai.json.sources) ? ai.json.sources : []).map(String).filter((id) => ids.has(id)); // 없는 번호는 버림
    const foundIt = ai.json.found !== false && used.length > 0;
    return send(res, 200, {
      ok: true, mode: 'ai', q: masked, pii, topics,
      provider: ai.provider, model: ai.model,
      found: foundIt,
      answer: foundIt ? ai.json.answer.trim() : `참고 문서에서 이 질문에 맞는 내용을 찾지 못했어요. ${CONTACT}로 문의해 주세요.`,
      sources: foundIt ? all.filter((s) => used.includes(s.id)) : [],
      tried: ai.tried.map(({ provider, ok, reason }) => ({ provider, ok, reason })),
    });
  }

  // AI 가 모두 실패 → 검색된 원문 조각을 그대로 보여 준다
  return send(res, 200, {
    ok: true, mode: 'search', q: masked, pii, topics,
    answer: 'AI 연결이 되지 않아, 질문과 가장 가까운 참고 문서 내용을 그대로 보여 드려요.',
    sources: all.slice(0, 3),
    tried: ai.tried.map(({ provider, ok, reason }) => ({ provider, ok, reason })),
  });
}

export { search as _search };
