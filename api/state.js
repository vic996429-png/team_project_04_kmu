// /api/state — 여러 사람이 함께 보는 시연 데이터(민원·판단 이력·AI 표시 스위치·담당자 부담 응답)
// GET  ?rev=N   → 바뀐 것이 없으면 { same: true }, 있으면 { rev, state }
// POST { ops }  → 서버가 순서대로 적용하고 새 상태를 돌려준다. 판단 이력의 순번·지문 사슬은 서버가 다시 매긴다.
// 공유 저장소가 없으면 503 { shared: false } → 화면은 브라우저 저장으로 동작한다.
import { send, readJson, reject } from './_lib/http.js';
import { backendName, load, save, chainAppend } from './_lib/shared.js';
import { rateLimit } from './_lib/limit.js';
import { readEnv } from './_lib/env.js';

const MAX_COMPLAINTS = 400;
const MAX_LOG = 4000;
const ID_RE = /^SB-[A-Z0-9-]{3,30}$/;

// 화면에 보여 줄 필드만 남긴다(민원인 브라우저 전용 표시 「mine」·사진 원본은 서버에 두지 않음)
function clean(c) {
  const { mine, photos, ...rest } = c || {};
  return rest;
}

function apply(state, op, out) {
  switch (op.t) {
    case 'init': {
      if (state.seeded) { out.skipped.push('init'); return; }
      state.complaints = (op.complaints || []).slice(0, MAX_COMPLAINTS).map(clean);
      for (const e of op.log || []) chainAppend(state.log, e);
      state.manual = !!op.manual;
      state.seeded = true;
      return;
    }
    case 'put': {
      const c = clean(op.c);
      if (!c.id || !ID_RE.test(c.id)) { out.skipped.push('put:id'); return; }
      const i = state.complaints.findIndex((x) => x.id === c.id);
      if (i < 0) {
        if (state.complaints.length >= MAX_COMPLAINTS) { out.skipped.push('put:full'); return; }
        state.complaints.unshift(c);
      } else if (op.isNew && state.complaints[i].createdAt !== c.createdAt) {
        // 다른 사람이 같은 번호를 먼저 썼으면 뒤에 붙여 새 번호로
        let n = 2; let id = `${c.id}-${n}`;
        while (state.complaints.some((x) => x.id === id)) id = `${c.id}-${++n}`;
        out.idMap[c.id] = id;
        state.complaints.unshift({ ...c, id });
      } else {
        state.complaints[i] = { ...state.complaints[i], ...c };
      }
      return;
    }
    case 'log': {
      for (const e of (op.rows || []).slice(0, 50)) {
        const row = { ...e };
        if (row.complaintId && out.idMap[row.complaintId]) row.complaintId = out.idMap[row.complaintId];
        chainAppend(state.log, row);
      }
      if (state.log.length > MAX_LOG) state.log = state.log.slice(-MAX_LOG); // 시연 저장소 크기 보호(앞부분은 잘림 — 화면에 안내)
      return;
    }
    case 'manual': state.manual = !!op.on; return;
    case 'burden': {
      const v = Number(op.v);
      if (v >= 1 && v <= 5) state.burden.push({ at: new Date().toISOString(), v });
      return;
    }
    case 'reset': {
      const code = readEnv('SBF_RESET_CODE').value;
      if (!code || String(op.code || '') !== code) { out.denied = true; return; }
      state.complaints = (op.complaints || []).slice(0, MAX_COMPLAINTS).map(clean);
      for (const e of op.log || []) chainAppend(state.log, e);
      state.manual = false;
      state.burden = [];
      state.seeded = true;
      return;
    }
    default: out.skipped.push(String(op.t));
  }
}

export default async function handler(req, res) {
  const backend = backendName();
  if (!backend) return send(res, 503, { shared: false, error: '공유 저장소가 연결되지 않음 — 브라우저 저장으로 동작' });

  if (req.method === 'GET') {
    const rev = Number(new URL(req.url, 'http://x').searchParams.get('rev'));
    const { state } = await load();
    if (Number.isFinite(rev) && rev === state.rev && state.rev > 0) return send(res, 200, { shared: true, backend, same: true, rev });
    return send(res, 200, { shared: true, backend, rev: state.rev, state });
  }
  if (req.method !== 'POST') return send(res, 405, { error: 'GET 또는 POST' });

  const lim = rateLimit(req, 'state', { limit: 90, windowMs: 60_000 });
  if (!lim.ok) return reject(res, 429, '잠시 뒤 다시 저장합니다', { retryAfter: lim.retryAfter });
  const body = await readJson(req, 400 * 1024);
  if (body.__tooLarge) return reject(res, 413, '한 번에 보내는 양이 너무 큽니다');
  const ops = Array.isArray(body.ops) ? body.ops.slice(0, 60) : [];
  if (!ops.length) return send(res, 400, { error: 'ops 가 비어 있음' });

  let lastErr = null; let lastEtag = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const { state, etag } = await load({ fresh: true });
    lastEtag = etag;
    const out = { idMap: {}, skipped: [], denied: false };
    for (const op of ops) apply(state, op, out);
    if (out.denied) return send(res, 403, { shared: true, error: '초기화 코드가 맞지 않습니다', rev: state.rev });
    state.rev += 1;
    state.updatedAt = new Date().toISOString();
    try {
      await save(state, etag);
      return send(res, 200, { shared: true, backend, rev: state.rev, state, idMap: out.idMap, skipped: out.skipped });
    } catch (e) {
      lastErr = e.cause?.message || e.message;
      if (!e.conflict) return send(res, 500, { shared: true, error: `저장 실패: ${e.message}` });
      await new Promise((r) => setTimeout(r, 80 + Math.random() * 200)); // 다른 사람이 먼저 저장함 → 다시 읽고 다시 적용
    }
  }
  return send(res, 409, { shared: true, error: '동시에 저장하는 사람이 많아 잠시 뒤 다시 시도합니다', detail: { lastErr, etagSeen: lastEtag ? String(lastEtag).slice(0, 40) : null } });
}
