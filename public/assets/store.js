// 저장 — 공유 저장소(/api/state)에 연결되면 여러 사람이 같은 민원·판단 이력을 본다. 연결이 안 되면 이 브라우저에만 저장(시연용).
// 화면 코드는 그대로 동기 함수(getComplaints 등)를 쓰고, 이 파일이 브라우저 사본을 서버와 맞춘다.
// 실제 민원·개인정보는 넣지 않는다(기획 제약 R4-5).
// 판단 이력은 덧붙이기만 한다. 각 줄에 앞 줄의 지문(해시)을 넣어, 중간을 고치면 관리자 화면에서 드러난다.

import { REAL_CASES } from './real-cases.js';
import { REAL_REVIEW } from './real-review.js';

const K = { list: 'sbf.complaints', log: 'sbf.log', manual: 'sbf.manual', seeded: 'sbf.seeded.v1', interim: 'sbf.interim.v1', auto: 'sbf.auto.v2', mine: 'sbf.mine', burden: 'sbf.burden', pending: 'sbf.pending' };
export const STAGES = ['정상', '검토필요', '차단후보'];
export const CHANGE_REASONS = ['문맥상 정당한 요구임', '표현 수위가 AI 판단보다 낮음', '표현 수위가 AI 판단보다 높음', '1·2차 판단이 엇갈려 직접 확인함', '기타'];

const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const rawWrite = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 저장 공간 부족 — 공유 저장소에는 그대로 보냄 */ } };
const write = (k, v) => {
  rawWrite(k, v);
  if (!SH.on || SH.suspend) return;
  if (k === K.list) diffList(v);
  else if (k === K.manual) queue({ t: 'manual', on: !!v });
};

// ── 공유 저장소 맞추기 ─────────────────────────
const SH = { on: false, backend: null, rev: 0, base: new Map(), queue: read('sbf.pending', []), timer: null, busy: null, suspend: false, captured: null, syncedAt: null, seeded: false };
const cleanC = ({ mine, photos, ...rest }) => rest;
function diffList(list) {
  for (const c of list) {
    const j = JSON.stringify(cleanC(c));
    if (SH.base.get(c.id) === j) continue;
    queue({ t: 'put', c: cleanC(c), isNew: !SH.base.has(c.id) });
    SH.base.set(c.id, j);
  }
}
function queue(op) {
  SH.queue.push(op);
  rawWrite(K.pending, SH.queue);
  clearTimeout(SH.timer);
  SH.timer = setTimeout(() => { flush().catch(() => {}); }, 250);
}
function applyServer(rev, state) {
  SH.rev = rev; SH.seeded = !!state.seeded; SH.syncedAt = new Date();
  rawWrite(K.list, state.complaints || []);
  rawWrite(K.log, state.log || []);
  rawWrite(K.manual, !!state.manual);
  rawWrite(K.burden, state.burden || []);
  SH.base = new Map((state.complaints || []).map((c) => [c.id, JSON.stringify(cleanC(c))]));
  window.dispatchEvent(new CustomEvent('sbf:sync', { detail: { rev } }));
}
// 모아 둔 변경을 서버에 보낸다. 서버가 적용한 결과(다른 사람 변경 포함)로 브라우저 사본을 바꾼다
export async function flush() {
  if (!SH.on) return { idMap: {} };
  if (SH.busy) { await SH.busy.catch(() => {}); if (!SH.queue.length) return { idMap: {} }; }
  clearTimeout(SH.timer);
  if (!SH.queue.length) return { idMap: {} };
  const ops = SH.queue.splice(0, 60);
  rawWrite(K.pending, SH.queue);
  SH.busy = (async () => {
    const r = await fetch('/api/state', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ops }) });
    const j = await r.json().catch(() => ({}));
    if (r.status === 403) { await pull(true); const e = new Error(j.error || '권한 없음'); e.denied = true; throw e; }
    if (!r.ok) { SH.queue.unshift(...ops.filter((o) => o.t !== 'reset')); rawWrite(K.pending, SH.queue); throw new Error(j.error || `저장 실패(${r.status})`); }
    const idMap = j.idMap || {};
    if (Object.keys(idMap).length) {
      const mine = read(K.mine, []).map((x) => idMap[x] || x); rawWrite(K.mine, mine);
      SH.queue.forEach((o) => { if (o.c && idMap[o.c.id]) o.c.id = idMap[o.c.id]; });
    }
    if (!SH.queue.length) applyServer(j.rev, j.state); else SH.rev = j.rev;
    return { idMap };
  })();
  try { return await SH.busy; } finally { SH.busy = null; if (SH.queue.length) SH.timer = setTimeout(() => { flush().catch(() => {}); }, 300); }
}
async function pull(force = false) {
  if (!SH.on || (!force && (SH.queue.length || SH.busy))) return;
  const r = await fetch(`/api/state${force ? '' : `?rev=${SH.rev}`}`, { cache: 'no-store' }).catch(() => null);
  if (!r || !r.ok) return;
  const j = await r.json().catch(() => null);
  if (j && !j.same && j.state && (force || !SH.queue.length)) applyServer(j.rev, j.state);
  else if (j?.same) SH.syncedAt = new Date();
}
export const sharedInfo = () => ({ on: SH.on, backend: SH.backend, rev: SH.rev, syncedAt: SH.syncedAt, pending: SH.queue.length });
// 화면 모듈은 처음 그리기 전에 await ready 로 서버 상태를 받아 둔다
export const ready = (async () => {
  try {
    const r = await fetch('/api/state', { cache: 'no-store' });
    if (r.status !== 200) return false;
    const j = await r.json();
    SH.on = true; SH.backend = j.backend;
    applyServer(j.rev, j.state);
    if (SH.queue.length) await flush().catch(() => {});
    setInterval(() => { if (document.visibilityState === 'visible') pull().catch(() => {}); }, 15000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pull().catch(() => {}); });
    return true;
  } catch { return false; }
})();
// 화면 머리에 저장 방식 표시 — 공유인지, 이 브라우저에만 저장인지
ready.then((on) => {
  const head = document.querySelector('.page-head h1');
  if (!head || document.getElementById('store-mode')) return;
  const b = document.createElement('p');
  b.id = 'store-mode';
  b.className = `store-mode ${on ? 'is-shared' : ''}`;
  b.textContent = on ? '공유 저장소 연결됨 · 모든 시연 참가자가 같은 데이터를 봅니다(실제 개인정보 입력 금지)' : '이 브라우저에만 저장됩니다(공유 저장소 미연결)';
  head.insertAdjacentElement('afterend', b);
});
export const isMine = (c) => !!c && (c.mine === true || read(K.mine, []).includes(c.id));

// ── 공통 도우미 ────────────────────────────────
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
// ○○ 와 *** 를 「가림 테이프」로 바꿔 그린다
export function taped(s) {
  return esc(s).replace(/○○/g, '<span class="tape" role="img" aria-label="가린 표현"></span>')
    .replace(/\*\*\*/g, '<span class="tape tape--pii" role="img" aria-label="가린 개인정보"></span>');
}
// 원문에서 목록에 걸린 표현을 표시(글자 사이 띄어쓰기·기호 허용, 한글은 끼워 넣기로 보지 않음)
export function highlight(text, terms = []) {
  let html = esc(text);
  for (const t of terms) {
    if (!t || /[○()]/.test(t)) continue;
    const re = new RegExp(t.split('').map((c) => esc(c).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^가-힣ㄱ-ㅣA-Za-z<>]*'), 'g');
    html = html.replace(re, (m) => `<mark class="hit">${m}</mark>`);
  }
  return html;
}
export const stageClass = (s) => ({ 정상: 'normal', 검토필요: 'review', 차단후보: 'block' }[s] || '');
export function stageBadge(s) {
  if (!s) return '<span class="badge">AI 미표시</span>';
  return `<span class="badge badge--${stageClass(s)}"><span class="dot dot--${stageClass(s)}" aria-hidden="true"></span>${esc(s)}</span>`;
}
export function fmt(iso) {
  const d = new Date(iso);
  return `${d.getMonth() + 1}.${d.getDate()}. ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
export function snackbar(msg) {
  document.querySelector('.snackbar')?.remove();
  const el = Object.assign(document.createElement('div'), { className: 'snackbar', role: 'status', textContent: msg });
  document.body.append(el);
  setTimeout(() => el.remove(), 3200);
}
export async function api(path, body) {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `요청 실패(${r.status})`);
  return j;
}

// ── 판단 이력(덧붙이기 전용, 지문 사슬) ─────────
function fnv(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
export function getLog() { return read(K.log, []); }
export function appendLog(entry) {
  const log = getLog();
  const prev = log.length ? log[log.length - 1].hash : '00000000';
  const row = { seq: log.length + 1, at: new Date().toISOString(), ...entry, prev };
  row.hash = fnv(prev + JSON.stringify({ ...row, hash: undefined }));
  log.push(row);
  rawWrite(K.log, log);
  if (SH.on) {
    const { seq, prev: _p, hash: _h, ...plain } = row;
    if (SH.suspend) SH.captured?.push(plain); else queue({ t: 'log', rows: [plain] });
  }
  return row;
}
export function verifyLog() {
  let prev = '00000000';
  for (const row of getLog()) {
    const expect = fnv(prev + JSON.stringify({ ...row, hash: undefined }));
    if (row.prev !== prev || row.hash !== expect) return { ok: false, at: row.seq };
    prev = row.hash;
  }
  return { ok: true };
}

// ── 민원 ──────────────────────────────────────
export function getComplaints() { return read(K.list, []); }
export function getComplaint(id) { return getComplaints().find((c) => c.id === id); }
function nextId(list) {
  // 여러 사람이 동시에 접수해도 번호가 겹치지 않게 뒤 4자리는 무작위(겹치면 서버가 -2 를 붙임)
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  let id;
  do { id = `SB-${ymd}-${String(Math.floor(1000 + Math.random() * 9000))}`; } while (list.some((c) => c.id === id));
  return id;
}
// 첨부 사진은 민원 목록과 따로 저장한다(목록을 가볍게 유지). 저장 공간이 모자라면 글만 접수한다
const PHOTO_KEY = (id) => `sbf.photo.${id}`;
export function getPhotos(id) {
  let local = [];
  try { local = JSON.parse(localStorage.getItem(PHOTO_KEY(id)) || '[]'); } catch { local = []; }
  if (local.length) return local;
  const c = getComplaint(id);
  if (c?.photoShared && c.photoCount) return Array.from({ length: c.photoCount }, (_, i) => ({ src: `/api/photo?id=${encodeURIComponent(id)}&n=${i + 1}`, w: 4, h: 3 }));
  return [];
}
async function uploadPhotos(id, photos) {
  const r = await fetch('/api/photo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, photos: photos.map((p) => p.src) }) });
  const j = await r.json().catch(() => ({}));
  return r.ok ? j.saved || 0 : 0;
}
function savePhotos(id, photos) { try { localStorage.setItem(PHOTO_KEY(id), JSON.stringify(photos)); return true; } catch { return false; } }

export function addComplaint(data) {
  const list = getComplaints();
  const { photos, ...rest } = data;
  const c = { id: nextId(list), createdAt: new Date().toISOString(), officerStage: null, officerReason: null, decidedAt: null, mine: true, ...rest };
  if (photos?.length) { c.photoCount = photos.length; c.photoSaved = savePhotos(c.id, photos); }
  c.dept = DEPTS[c.category] || DEPTS.기타;
  list.unshift(c);
  write(K.list, list);
  rawWrite(K.mine, [...read(K.mine, []), c.id]);
  appendLog({ complaintId: c.id, actor: '민원인', action: '접수', choice: c.citizenChoice || '바로 접수', input: c.masked || '', ...(c.photoCount ? { photos: c.photoCount } : {}) });
  if (c.stage) appendLog({ complaintId: c.id, actor: 'AI', action: 'AI 표시', toStage: c.stage, lexiconStage: c.lexiconStage, aiStage: c.aiStage, provider: c.provider || (c.demo ? '시연 값' : null), model: c.model || null });
  autoReceipt(c.id);
  return getComplaint(c.id);
}
// 접수 확정 — 공유 저장소에 저장하고(번호가 겹치면 서버가 바꾼 번호로), 사진도 올린다
export async function submitComplaint(data) {
  const c = addComplaint(data);
  if (!SH.on) return c;
  let id = c.id;
  try { const { idMap } = await flush(); id = idMap[c.id] || c.id; } catch { return getComplaint(id); }
  if (data.photos?.length) {
    const saved = await uploadPhotos(id, data.photos).catch(() => 0);
    if (saved) {
      try { localStorage.setItem(PHOTO_KEY(id), JSON.stringify(data.photos)); } catch { /* 공간 부족이면 서버 사진을 씀 */ }
      const list = getComplaints(); const x = list.find((y) => y.id === id);
      if (x) { x.photoShared = true; x.photoSaved = true; x.photoCount = saved; write(K.list, list); await flush().catch(() => {}); }
    }
  }
  return getComplaint(id);
}
export function decide(id, stage, reason) {
  const list = getComplaints();
  const c = list.find((x) => x.id === id);
  if (!c) return null;
  const from = c.officerStage ?? c.stage;
  c.officerStage = stage;
  c.officerReason = reason || null;
  c.decidedAt = new Date().toISOString();
  write(K.list, list);
  appendLog({ complaintId: id, actor: '담당자', action: stage === c.stage ? '단계 확정' : '단계 변경', fromStage: from, toStage: stage, aiStage: c.stage, reason: reason || null });
  return c;
}
export const effectiveStage = (c) => c.officerStage ?? c.stage;

// R4: 원문을 열람 전에 보여 줘도 되는 경우 — AI 가 실제로 「정상」이라고 판단했고 최종 결합도 정상일 때만
export const isOpenByDefault = (c) => c.stage === '정상' && c.aiStage === '정상';

// R3: 담당자·관리자 화면에 쓰는 제목. 원문을 열 수 있는 글은 원래 제목, 그 밖에는 가린 제목
export function safeTitleOf(c) {
  if (isOpenByDefault(c) || c.seed) return c.title;
  if (c.safeTitle) return c.safeTitle;
  return '제목 가림 · 원문 보기에서 확인';
}

// 소명 의견 — 표현을 가린 채 처리하기로 확정된 민원에 민원인이 의견을 낸다(기획서 4.3, 기한 7일은 [팀 설계안])
export function addObjection(id, text) {
  const list = getComplaints();
  const c = list.find((x) => x.id === id);
  if (!c) return null;
  c.objections = [...(c.objections || []), { at: new Date().toISOString(), text }];
  write(K.list, list);
  appendLog({ complaintId: id, actor: '민원인', action: '소명 의견 제출' });
  return c;
}

// ── 확정 이후 처리 단계(차단후보 확정 뒤) ─────────────
// 1 확정 → 2 담당자 보호(성북구 보호 조례 제6~8조) → 3 기관 대응(시행령 제4조①4호) → 4 기관장 고발 검토(시행령 제4조①5의2호)
// 시스템은 단계를 「기록하고 근거를 묶어 줄」 뿐 실행·제재하지 않는다. 각 단계는 사람이 정한다(R4).
export const ESC_STEPS = [
  { level: 1, name: '확정', who: '담당자', basis: '기획안 4.3' },
  { level: 2, name: '담당자 보호 지원', who: '담당자 신청 · 부서장 결정', basis: '성북구 보호 조례 제6·7·8조' },
  { level: 3, name: '기관 대응으로 넘김', who: '부서 관리자', basis: '민원처리법 시행령 제4조제1항제4호 · 행안부·권익위 「기관 책임 대응」' },
  { level: 4, name: '고발 검토 요청', who: '기관장', basis: '민원처리법 시행령 제4조제1항제5호의2 · 성북구 보호 조례 제6조제1항제2호' },
];
export function escalate(id, level, detail = {}) {
  const list = getComplaints();
  const c = list.find((x) => x.id === id);
  if (!c) return null;
  const step = ESC_STEPS.find((s) => s.level === level);
  c.escalation = [...(c.escalation || []), { level, at: new Date().toISOString(), ...detail }];
  write(K.list, list);
  appendLog({ complaintId: id, actor: step?.who || '담당자', action: `처리 단계 ${level} · ${step?.name || ''}`, reason: detail.reason || null });
  return c;
}
export function markObjection(id, how) {
  const list = getComplaints();
  const c = list.find((x) => x.id === id);
  if (!c) return null;
  c.objectionClosed = { at: new Date().toISOString(), how };
  write(K.list, list);
  appendLog({ complaintId: id, actor: '담당자', action: how });
  return c;
}

// 처리 기한: 접수일 다음 날부터 주말을 뺀 n일째(공휴일은 반영하지 않음)
export function dueDate(iso, days = 7) {
  const d = new Date(iso);
  let n = 0;
  while (n < days) {
    d.setDate(d.getDate() + 1);
    if (d.getDay() !== 0 && d.getDay() !== 6) n += 1;
  }
  return d;
}

// ── 중간답변(처리 진행 안내·처리기간 연장 통지) ─────────────
// 「민원 처리에 관한 법률 시행령」 제21조(처리기간의 연장 등, 2026.5.6. 개정)·제23조(처리진행상황 등의 통지)
// · 연장은 처리기간의 범위에서 한 차례. 다시 연장하려면 민원인 동의가 필요(시제품은 지원하지 않음)
// · 단순 업무과중, 담당자 지정 지연·부재는 연장 사유가 될 수 없음 → 확정 이후 3단계 「담당자 분리」로 처리를 늦추지 않음
// · 연장하면 사유와 처리완료 예정일을 지체 없이 민원인에게 알림
export const INTERIM_KINDS = ['접수 확인', '처리 진행 안내', '처리기간 연장 통지'];
export const OFFICER_KINDS = ['처리 진행 안내', '처리기간 연장 통지']; // 「접수 확인」은 필터가 자동으로 보냄
export const AUTO_BY = '안심 민원 필터(자동)';
// 분야 → 처리 부서(시제품 배정 예시. 실제 배정 기준은 구청 사무분장에 따름 [확인 필요])
export const DEPTS = { '도로·시설': '도로과', '교통·주차': '교통행정과', '환경·청소': '청소행정과', 복지: '복지정책과', 기타: '감사담당관(부서 배정 전)' };
export const deptOf = (c) => c.dept || DEPTS[c.category] || DEPTS.기타;
export const EXTEND_REASONS = [
  '관계 기관·부서의 협조가 필요한 경우 (시행령 제21조제1항제1호)',
  '사실관계 또는 현장 확인이 필요한 경우 (같은 항 제2호)',
  '천재지변이나 그 밖의 불가항력적인 사유 (같은 항 제3호)',
  '그 밖에 제1호부터 제3호까지에 준하는 사유 (같은 항 제4호)',
];
export const NOT_EXTEND_REASONS = '단순 업무과중, 담당자 지정 지연 또는 부재';
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export function originalDue(c) { return dueDate(c.createdAt); }
export function maxExtendedDue(c) { return dueDate(originalDue(c).toISOString()); } // 처리기간(7일) 범위에서 한 차례
export function dueOf(c) { return c.extension?.due ? new Date(`${c.extension.due}T23:59:59`) : originalDue(c); }
export { isoDay };
export function addInterim(id, { kind, text, reason = null, due = null, actor = '담당자', at = null, by = '담당자' }) {
  const list = getComplaints();
  const c = list.find((x) => x.id === id);
  if (!c) return { ok: false, error: '민원을 찾을 수 없습니다.' };
  if (!INTERIM_KINDS.includes(kind)) return { ok: false, error: '중간답변 종류를 고르세요.' };
  if (!String(text || '').trim()) return { ok: false, error: '민원인에게 보낼 내용을 적어 주세요.' };
  if (kind === '처리기간 연장 통지') {
    if (c.extension) return { ok: false, error: '처리기간은 한 차례만 연장할 수 있습니다. 다시 연장하려면 민원인 동의가 필요합니다(시행령 제21조제1항 단서).' };
    if (!EXTEND_REASONS.includes(reason)) return { ok: false, error: '연장 사유를 시행령 제21조제1항 각 호에서 고르세요.' };
    // 날짜(일) 단위로 비교한다 — 시각까지 비교하면 마지막 허용일이 잘못 거절됨
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(due || ''))) return { ok: false, error: '처리완료 예정일을 정해 주세요.' };
    if (due <= isoDay(originalDue(c))) return { ok: false, error: '처리완료 예정일은 원래 처리 기한보다 뒤여야 합니다.' };
    if (due > isoDay(maxExtendedDue(c))) return { ok: false, error: `처리기간의 범위(7일) 안에서만 연장할 수 있습니다. 가장 늦은 날: ${isoDay(maxExtendedDue(c))}` };
  }
  const item = { at: at || new Date().toISOString(), kind, text: String(text).trim().slice(0, 1000), reason, due, by, dept: deptOf(c) };
  c.interim = [...(c.interim || []), item];
  if (kind === '처리기간 연장 통지') c.extension = { at: item.at, reason, due };
  write(K.list, list);
  appendLog({ complaintId: id, actor, action: `중간답변 · ${kind}`, reason: kind === '처리기간 연장 통지' ? `${reason} → 예정일 ${due}` : null });
  return { ok: true, complaint: c };
}

// ── 자동 중간답변: 지금 감사담당관이 손으로 남기는 「기한 내에 답변하겠다」 안내를 필터가 대신 보낸다 ──
// · 접수 즉시: 배정 부서·처리 기한을 담은 「접수 확인」
// · 기한 2일 전까지 답변이 없으면: 「처리 진행 안내」 + 담당자에게 연장 검토 알림
// · 처리기간 연장은 법정 사유·예정일을 사람이 정해야 하므로 필터는 초안만 쓰고 담당자가 보낸다(시행령 제21조)
// · 거친 표현이 있는 민원에도 같은 말투로 응대한다 — 담당자가 원문을 읽고 첫 응대를 하지 않아도 된다
export function receiptText(c) {
  return `안녕하십니까? 보내주신 민원은 ${deptOf(c)}에 배정되었습니다. 내용을 확인하여 처리 기한(${isoDay(dueOf(c))})까지 답변드리겠습니다. 감사합니다.`;
}
export function autoReceipt(id, at = null) {
  const c = getComplaint(id);
  if (!c || (c.interim || []).some((i) => i.kind === '접수 확인')) return;
  addInterim(id, { kind: '접수 확인', by: AUTO_BY, actor: 'AI(자동 중간답변)', at, text: receiptText(c) });
}
export function runAutoNotices(now = Date.now()) {
  for (const c of getComplaints()) {
    if (c.finalAnswer || c.autoDueSent || c.extension) continue;
    const days = Math.ceil((new Date(dueOf(c)).setHours(23, 59, 59) - now) / 864e5);
    if (days > 2) continue;
    addInterim(c.id, { kind: '처리 진행 안내', by: AUTO_BY, actor: 'AI(자동 중간답변)',
      text: `안녕하십니까? 보내주신 민원은 ${deptOf(c)}에서 검토하고 있습니다. 처리 기한(${isoDay(dueOf(c))}) 안에 답변드리겠으며, 기한 안에 끝내기 어려우면 사유와 예정일을 따로 알려 드리겠습니다.` });
    const list = getComplaints();
    const x = list.find((y) => y.id === c.id);
    x.autoDueSent = true; x.needsExtensionCheck = days >= 0;
    write(K.list, list);
  }
}
export function addFinalAnswer(id, text) {
  const list = getComplaints();
  const c = list.find((x) => x.id === id);
  if (!c) return { ok: false, error: '민원을 찾을 수 없습니다.' };
  if (!String(text || '').trim()) return { ok: false, error: '답변 내용을 적어 주세요.' };
  c.finalAnswer = { at: new Date().toISOString(), dept: deptOf(c), text: String(text).trim().slice(0, 3000) };
  c.answeredAt = c.finalAnswer.at;
  c.needsExtensionCheck = false;
  write(K.list, list);
  appendLog({ complaintId: id, actor: '담당자', action: '최종 답변' });
  return { ok: true, complaint: c };
}
// 민원인에게 보이는 진행 상태(구청장에게 바란다의 「답변」 칸과 같은 말)
export const STATUS_STEPS = ['접수', '부서 배정', '검토 중', '답변 완료'];
export function statusOf(c) {
  if (c.finalAnswer) return '완료(답변)';
  if (c.officerStage || c.escalation?.length || (c.interim || []).some((i) => i.by !== AUTO_BY)) return '처리중';
  return '접수';
}
export function statusStep(c) {
  if (c.finalAnswer) return 3;
  if (statusOf(c) === '처리중') return 2;
  return (c.interim || []).some((i) => i.kind === '접수 확인') ? 1 : 0;
}

// ── 수동 모드(AI 표시 일시 중지) ─────────────────
export const isManual = () => read(K.manual, false) === true;
// 담당자 체감 부담(익명 5점) — 공유 저장소에 함께 모은다
export const getBurden = () => read(K.burden, []);
export function addBurden(v) {
  const rows = [...getBurden(), { at: new Date().toISOString(), v }];
  rawWrite(K.burden, rows);
  if (SH.on) queue({ t: 'burden', v });
}
export function setManual(on, reason) {
  write(K.manual, !!on);
  appendLog({ actor: '관리자', action: on ? 'AI 표시 일시 중지' : 'AI 표시 다시 켜기', reason: reason || null });
}

// ── 시연 데이터: 기획서 표 2 [가상 예시] 10건 ──────
const SEED = [
  ['가로등 고장', '도로·시설', '성북동 골목 가로등이 일주일째 꺼져 있어 밤길이 위험합니다. 빨리 고쳐 주세요.', '정상', '정상', '정상', [], '생활 불편을 공격 표현 없이 요청함', '가로등 수리 요청', null, '성북동 골목 가로등이 일주일째 꺼져 있어 수리를 요청함.'],
  ['불법주차 단속 기준', '교통·주차', '불법주차 단속 기준이 부서마다 달라 주민만 피해를 봅니다. 지침을 다시 검토해야 합니다.', '정상', '정상', '정상', [], '정책 비판은 정당한 의견', '단속 기준 통일 요청', null, '부서마다 다른 불법주차 단속 기준을 다시 검토해 달라는 요청.'],
  ['도로 보수 재요청', '도로·시설', '도대체 몇 번을 건의해야 도로를 고쳐 줍니까? 정말 답답하고 화가 납니다.', '정상', '정상', '정상', [], '강한 불만이지만 특정인 모욕·욕설 없음', '도로 보수 요청', null, '여러 번 건의한 도로 보수가 되지 않아 처리를 다시 요청함.'],
  ['업무 처리 불만', '기타', '담당자가 일을 이렇게밖에 못 하나요? 업무 처리가 너무 미숙합니다.', '정상', '정상', '정상', [], '업무 능력 비판이며 욕설·인격 모욕 아님', '업무 처리 개선 요청', null, '담당자의 업무 처리가 미숙하다는 불만.'],
  ['직원 근무 태도', '기타', '구청 직원분들은 하루 종일 커피만 마시며 신선놀음 하시나 봐요.', '검토필요', '검토필요', '검토필요', ['신선놀음'], '직접 욕설은 없으나 집단을 비꼬는 맥락', '근무 태도에 대한 의견으로 볼 여지가 있음', '구청 직원분들의 근무 태도가 아쉽습니다.', '구청 직원의 근무 태도에 대한 불만.'],
  ['처리 결과 불만', '기타', '담당자분 완전 ○○ 수준이네요. 초등학생도 이것보단 잘하겠어요 ㅋㅋ', '검토필요', '검토필요', '검토필요', ['초등학생도'], '은어·조롱이 섞여 사람의 판단이 필요', '처리 결과에 대한 불만 제기', '담당자분의 업무 처리가 많이 미흡하다고 느낍니다.', '담당자의 처리 결과가 미흡하다는 불만.'],
  ['징계 청구 예고', '기타', '그렇게 일하면 목 날아갈 줄 알아. 정식으로 징계 청구할 테니 각오해.', '검토필요', '검토필요', '차단후보', ['목날아', '각오해'], '징계 청구는 정당한 권리이나 위협적 표현이 섞임(1·2차 판단 충돌 예)', '정식 징계 청구 의사 표시는 정당한 권리', '이런 방식으로 업무를 처리하시면 정식으로 징계를 청구하겠습니다.', '업무 처리에 불만이 있어 징계를 청구하겠다는 의사 표시.'],
  ['민원 처리 지연', '기타', '야 이 ○○들아, 민원 넣은 지가 언젠데 일을 안 해? 머리에 ○○만 찼냐?', '차단후보', '차단후보', '차단후보', ['○○(가린 욕설)'], '뚜렷한 욕설과 인격 모욕', '접수한 민원의 처리 지연에 대한 항의', '민원을 넣은 지 오래되었는데 아직 처리되지 않았습니다. 빨리 처리해 주세요.', '접수한 민원이 오랫동안 처리되지 않아 빠른 처리를 요구함.'],
  ['처리 기한 요구', '기타', '내일까지 처리 안 되면 ○○ 들고 찾아가서 가만 안 둔다.', '차단후보', '차단후보', '차단후보', ['가만안둔다', '찾아가서'], '흉기 언급과 신체 위협', '처리 기한에 대한 요구', '내일까지 처리해 주시기 바랍니다.', '내일까지 민원을 처리해 달라고 요구함(위협 표현 포함).'],
  ['민원 처리 요청', '기타', '목소리 들으니 기분 좋네, 민원 들어주면 맛있는 거 사줄게, 예쁘게 하고 나와.', '차단후보', '차단후보', '차단후보', ['예쁘게하고', '목소리들으니', '맛있는거사줄'], '성적 대상화·성희롱 표현', '민원 처리 요청(구체적 요구 없음)', '민원을 처리해 주시기 바랍니다.', '구체적 요구 없이 처리만 요청함(성희롱 표현 포함).'],
];

export function seedIfEmpty(force = false, code = '') {
  if (SH.on) {
    // 공유 저장소: 처음 한 번만 시연 데이터를 넣는다. 초기화는 모두에게 영향을 주므로 초기화 코드가 있어야 한다
    if (!force && SH.seeded) { runAutoNotices(); return Promise.resolve(); }
    SH.suspend = true; SH.captured = [];
    try {
      if (force) appendLog({ actor: '관리자', action: '시연 데이터 초기화', reason: '민원 목록을 시연 데이터로 되돌림(이력은 보존)' });
      buildSeed();
    } finally { SH.suspend = false; }
    const complaints = getComplaints(); const log = SH.captured; SH.captured = null;
    SH.base = new Map(complaints.map((c) => [c.id, JSON.stringify(cleanC(c))]));
    SH.seeded = true;
    queue(force ? { t: 'reset', code, complaints, log } : { t: 'init', complaints, log, manual: false });
    return flush();
  }
  // 이미 넣었거나, 민원이 하나라도 있으면 덮어쓰지 않는다(이전 판 시연 데이터에는 중간답변만 덧붙임)
  if (!force && (read(K.seeded, false) || getComplaints().length)) { seedInterim(); seedAuto(); runAutoNotices(); return Promise.resolve(); }
  // R8: 초기화해도 판단 이력은 지우지 않고, 초기화했다는 줄을 덧붙인다(덧붙이기 전용 원칙)
  if (force) {
    getComplaints().forEach((x) => localStorage.removeItem(PHOTO_KEY(x.id)));
    localStorage.removeItem(K.list); localStorage.removeItem(K.manual);
    appendLog({ actor: '관리자', action: '시연 데이터 초기화', reason: '민원 목록을 시연 데이터로 되돌림(이력은 보존)' });
  }
  buildSeed();
  return Promise.resolve();
}

// 실제 공개 민원 16건 — 라이브 AI 판단(실측)과 팀의 담당자 검토 결과를 그대로 넣는다(real-review.js)
function realSeeds() {
  return REAL_REVIEW.map((r, i) => {
    const rc = REAL_CASES.find((c) => c.no === r.no);
    const kst = (t) => new Date(`${t.replace(' ', 'T')}:00+09:00`).toISOString();
    const createdAt = kst(rc.at);
    const finalAt = kst(rc.final[1].length > 10 ? rc.final[1] : `${rc.final[1]} 18:00`);
    const rep = r.rep;
    return {
      id: `SB-REAL-${String(i + 1).padStart(2, '0')}`, createdAt, title: rc.title, category: rc.category,
      original: rc.body, masked: rc.body, stage: rep.stage, lexiconStage: rep.lex, aiStage: rep.ai,
      lexiconHits: rep.hits.map((t) => ({ term: t })), evidence: rep.stage === '정상' ? [] : [rc.body],
      reason: rep.reason, normalReason: rep.normalReason, softened: rep.softened || rc.body, summary: rep.summary,
      aiGenerated: true, provider: rep.provider, model: rep.model, demo: false, seed: true, real: true, realNo: rc.no, measuredAt: r.measuredAt,
      citizenChoice: rep.stage === '차단후보' ? '그대로 제출' : '바로 접수', basis: [],
      officerStage: r.review.stage, officerReason: r.review.reason, decidedAt: new Date(new Date(createdAt).getTime() + 40 * 60e3).toISOString(),
      dept: rc.final[0], realInterimAt: kst(rc.interim),
      finalAnswer: { at: finalAt, dept: rc.final[0], text: '실제 최종답변은 성북구청 누리집 원글에서 확인하세요(시제품에는 옮기지 않음).' }, answeredAt: finalAt,
    };
  });
}

function buildSeed() {
  const base = Date.now();
  const list = [];
  SEED.forEach(([title, category, text, stage, lex, ai, hits, reason, normalReason, softened, summary], i) => {
    const created = new Date(base - (SEED.length - i) * 3.7 * 3600e3).toISOString();
    list.unshift({
      id: `SB-DEMO-${String(i + 1).padStart(3, '0')}`, createdAt: created, title, category,
      original: text, masked: text, stage, lexiconStage: lex, aiStage: ai,
      lexiconHits: hits.map((t) => ({ term: t })), evidence: stage === '정상' ? [] : [text],
      reason, normalReason, softened: softened ?? text, summary,
      aiGenerated: false, provider: null, model: null, demo: true, seed: true,
      citizenChoice: stage === '차단후보' ? '그대로 제출' : '바로 접수',
      basis: [], officerStage: null, officerReason: null, decidedAt: null,
    });
  });
  const real = realSeeds();
  list.push(...real);
  write(K.list, list);
  for (const c of [...list].reverse().filter((x) => !x.real)) appendLog({ complaintId: c.id, actor: '시연 데이터', action: 'AI 표시', toStage: c.stage, lexiconStage: c.lexiconStage, aiStage: c.aiStage, provider: '시연 값' });
  for (const c of real) {
    appendLog({ complaintId: c.id, actor: 'AI', action: 'AI 표시', toStage: c.stage, lexiconStage: c.lexiconStage, aiStage: c.aiStage, provider: c.provider, model: c.model, at: c.createdAt, note: `실제 공개 민원 ${c.realNo} 실측(${c.measuredAt})` });
    appendLog({ complaintId: c.id, actor: '담당자(팀 검토)', action: c.officerStage === c.stage ? '단계 확정' : '단계 변경', fromStage: c.stage, toStage: c.officerStage, aiStage: c.stage, reason: c.officerReason, at: c.decidedAt });
  }
  write(K.seeded, true);
  write(K.interim, false);
  write(K.auto, false);
  seedInterim();
  seedAuto();
  runAutoNotices();
}

// 시연 민원에 자동 접수 확인을 붙이고, 1건은 최종 답변까지 끝난 상태로(민원인 화면에서 처리 과정 전체를 보이기 위함)
function seedAuto() {
  if (read(K.auto, false)) return;
  for (const c of getComplaints().filter((x) => x.seed)) {
    if (!c.dept) { const list = getComplaints(); const x = list.find((y) => y.id === c.id); x.dept = DEPTS[x.category] || DEPTS.기타; write(K.list, list); }
    autoReceipt(c.id, new Date(new Date(c.createdAt).getTime() + 5000).toISOString());
  }
  const p = getComplaint('SB-DEMO-002');
  if (p && !p.finalAnswer) {
    const list = getComplaints(); const x = list.find((y) => y.id === p.id);
    x.finalAnswer = { at: new Date(new Date(p.createdAt).getTime() + 26 * 3600e3).toISOString(), dept: deptOf(x),
      text: '1. 우리 구정에 관심을 주셔서 감사합니다.\n2. 불법주차 단속은 주정차 금지 구역 표지와 노면 표시를 기준으로 하며, 신고 위치는 다음 주부터 단속 순찰 구간에 넣겠습니다.\n3. 궁금한 점은 교통행정과로 문의해 주십시오. (시연용 가상 답변)' };
    x.answeredAt = x.finalAnswer.at; write(K.list, list);
    appendLog({ complaintId: p.id, actor: '시연 데이터', action: '최종 답변' });
  }
  write(K.auto, true);
}

// 시연용 「기존 중간답변」 2건 — 가로등(진행 안내), 도로 보수(현장 확인으로 연장 통지)
function seedInterim() {
  if (read(K.interim, false)) return;
  const list = getComplaints();
  const a = list.find((c) => c.id === 'SB-DEMO-001');
  const b = list.find((c) => c.id === 'SB-DEMO-003');
  if (a && !a.interim) addInterim(a.id, { kind: '처리 진행 안내', actor: '시연 데이터', at: new Date(new Date(a.createdAt).getTime() + 2 * 3600e3).toISOString(), text: '접수하신 민원은 도로시설팀에 배정되었습니다. 현장 점검 일정을 잡는 중이며, 처리 결과는 처리 기한 안에 답변드리겠습니다.' });
  if (b && !b.interim) {
    const due = new Date(originalDue(b)); due.setDate(due.getDate() + 3);
    while (due.getDay() === 0 || due.getDay() === 6) due.setDate(due.getDate() + 1);
    addInterim(b.id, { kind: '처리기간 연장 통지', actor: '시연 데이터', reason: EXTEND_REASONS[1], due: isoDay(due), at: new Date(new Date(b.createdAt).getTime() + 3 * 3600e3).toISOString(), text: '포장 상태를 현장에서 확인한 뒤 보수 범위를 정해야 해서 처리기간을 한 차례 연장합니다. 연장 사유와 처리완료 예정일을 알려 드립니다.' });
  }
  write(K.interim, true);
}
