// 관리·감독 화면 — 지표(기획서 3.7), 오분류 사례, 판단 이력, AI 표시 일시 중지, 연결 상태
import { api, esc, fmt, safeTitleOf, getComplaints, getLog, isManual, seedIfEmpty, setManual, snackbar, stageBadge, verifyLog, dueOf, isoDay, taped, AUTO_BY, statusOf, appendLog } from './store.js';

seedIfEmpty();
const $ = (s) => document.querySelector(s);
const pct = (a, b) => (b ? `${Math.round((a / b) * 1000) / 10}%` : '—');

function renderSwitch() {
  const on = !isManual();
  $('#ai-on').checked = on;
  $('#ai-on-label').textContent = on ? 'AI 표시 켜짐' : 'AI 표시 일시 중지 (수동 모드)';
  $('#manual-desc').textContent = on
    ? '민원 접수 때 AI가 단계를 표시합니다. 끄면 새 민원은 AI 표시 없이 담당자에게 갑니다.'
    : 'AI 표시를 멈춘 상태입니다. 새 민원은 「AI 미표시」로 담당자 현황판에 들어갑니다.';
}
// H9: 스위치를 바로 바꾸지 않고 확인 창에서 사유를 고른 뒤 바꾼다. 사유는 판단 이력에 남는다
const REASONS = {
  stop: ['판단 재검률이 높아짐(30% 초과)', 'AI 응답 오류·지연', '시스템 점검', '기타'],
  start: ['원인 확인·조치 완료', '점검 종료', '기타'],
};
let wantOn = null;
$('#ai-on').addEventListener('change', (e) => {
  wantOn = e.target.checked;
  e.target.checked = !wantOn; // 확인 전까지는 원래 상태 유지
  $('#ai-dialog-title').textContent = wantOn ? 'AI 표시를 다시 켤까요?' : 'AI 표시를 멈출까요?';
  $('#ai-dialog-desc').textContent = wantOn
    ? '켜면 새로 접수되는 민원부터 AI가 단계를 표시합니다.'
    : '멈추면 새 민원은 AI 표시 없이 「AI 미표시」로 담당자 현황판에 들어가고, 원문은 가린 채 보입니다. 이미 접수된 민원은 바뀌지 않습니다.';
  $('#ai-reason').innerHTML = '<option value="">사유를 고르세요</option>' + REASONS[wantOn ? 'start' : 'stop'].map((r) => `<option>${r}</option>`).join('');
  $('#ai-reason-etc').hidden = true; $('#ai-reason-etc').value = '';
  $('#ai-reason-err').textContent = '';
  $('#ai-ok').textContent = wantOn ? '다시 켜기' : '멈추기';
  $('#ai-dialog').showModal();
});
$('#ai-reason').addEventListener('change', (e) => { $('#ai-reason-etc').hidden = e.target.value !== '기타'; });
$('#ai-cancel').addEventListener('click', () => $('#ai-dialog').close());
$('#ai-form').addEventListener('submit', (e) => {
  const sel = $('#ai-reason').value;
  const reason = sel === '기타' ? $('#ai-reason-etc').value.trim() : sel;
  if (!reason) {
    e.preventDefault();
    $('#ai-reason-err').textContent = '사유를 골라 주세요.';
    (sel === '기타' ? $('#ai-reason-etc') : $('#ai-reason')).focus();
    return;
  }
  setManual(!wantOn, reason);
  renderAll();
  snackbar(wantOn ? 'AI 표시를 다시 켰습니다.' : 'AI 표시를 멈췄습니다.');
  setTimeout(() => $('#ai-on').focus(), 0);
});

const tile = (l, v, n, tone = '') => `<div class="stat ${tone}"><span class="stat__label">${l}</span><span class="stat__value">${v}</span><span class="stat__note">${n}</span></div>`;
const RECHECK_LIMIT = 0.3; // [팀 설계안]

// ① AI 판단 — 판단 재검률(KPI) = 담당자가 AI 단계를 바꾼 건 ÷ 담당자가 판단한 건
function renderAI() {
  const list = getComplaints();
  const decided = list.filter((c) => c.officerStage && c.stage);
  const changed = decided.filter((c) => c.officerStage !== c.stage);
  const rate = decided.length ? changed.length / decided.length : null;
  const over = rate !== null && rate > RECHECK_LIMIT;
  const by = (st) => list.filter((c) => c.stage === st).length;
  $('#stats-ai').innerHTML = [
    tile('판단 재검률 <span class="badge">성과지표</span>', rate === null ? '—' : pct(changed.length, decided.length), `바꾼 ${changed.length} ÷ 담당자 판단 ${decided.length} · 기준 30%`, over ? 'stat--alert' : ''),
    tile('<span class="dot dot--normal"></span>정상', by('정상'), 'AI 표시'),
    tile('<span class="dot dot--review"></span>검토필요', by('검토필요'), 'AI 표시'),
    tile('<span class="dot dot--block"></span>차단후보', by('차단후보'), 'AI 표시'),
  ].join('');
  $('#recheck').innerHTML = changed.length
    ? changed.map((c) => `<li><a href="/officer#${esc(c.id)}">${esc(c.id)}</a> ${taped(safeTitleOf(c))} <span class="recheck__move">${stageBadge(c.stage)} → ${stageBadge(c.officerStage)}</span> <span class="small muted">${esc(c.officerReason || '')}</span></li>`).join('')
    : '<li class="muted small">아직 없습니다. 담당자가 AI 단계를 바꾸면 여기에 쌓이고, 표현 목록·AI 기준을 고치는 자료가 됩니다.</li>';
  if (over && !isManual()) $('#manual-desc').innerHTML = `<b class="err">재검률이 기준(30%)을 넘었습니다. AI 표시를 멈추고 원인을 확인하세요.</b>`;
}

// ② 기한·안내
function renderDue() {
  const list = getComplaints();
  const open = list.filter((c) => !c.finalAnswer);
  const left = (c) => Math.ceil((new Date(dueOf(c)).setHours(23, 59, 59) - Date.now()) / 864e5);
  const soon = open.filter((c) => left(c) >= 0 && left(c) <= 2).length;
  const late = open.filter((c) => left(c) < 0).length;
  const auto = list.reduce((n, c) => n + (c.interim || []).filter((i) => i.by === AUTO_BY).length, 0);
  const ext = list.filter((c) => c.extension).length;
  $('#stats-due').innerHTML = [
    tile('처리 중', open.length, `답변 완료 ${list.length - open.length}건`),
    tile('기한 임박 (2일 이내)', soon, '필터가 진행 안내를 보냄', soon ? 'stat--warn' : ''),
    tile('기한 지남', late, '연장 통지 없이 지난 건', late ? 'stat--alert' : ''),
    tile('자동 중간답변', auto, '감사담당관 대신 필터가 보냄'),
    tile('처리기간 연장', ext, '시행령 제21조, 한 차례'),
  ].join('');
}

// ③ 보호 — 담당자 체감 부담(KPI) 5점 응답
const BURDEN = 'sbf.burden';
const readBurden = () => { try { return JSON.parse(localStorage.getItem(BURDEN)) || []; } catch { return []; } };
function renderProtect() {
  const list = getComplaints();
  const confirmed = list.filter((c) => c.officerStage === '차단후보');
  const lv = (n) => confirmed.filter((c) => (c.escalation || []).some((e) => e.level === n)).length;
  const b = readBurden();
  const avg = b.length ? (b.reduce((x, y) => x + y.v, 0) / b.length).toFixed(1) : '—';
  $('#stats-protect').innerHTML = [
    tile('차단후보 확정', confirmed.length, '표현을 가린 채 처리'),
    tile('보호 지원 신청', lv(2), '조례 제6~8조'),
    tile('기관 대응', lv(3), '시행령 제4조①4호'),
    tile('고발 검토 요청', lv(4), '기관장 결정'),
    tile('담당자 체감 부담 <span class="badge">성과지표</span>', avg, `5점 만점 · 응답 ${b.length}건`),
  ].join('');
}
$('#burden').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = Number(document.querySelector('input[name=burden]:checked')?.value);
  if (!v) { snackbar('1~5 중 하나를 골라 주세요.'); return; }
  localStorage.setItem(BURDEN, JSON.stringify([...readBurden(), { at: new Date().toISOString(), v }]));
  appendLog({ actor: '담당자', action: '체감 부담 응답', reason: `${v}점(익명)` });
  e.target.reset();
  renderProtect(); renderLog();
  snackbar('응답을 기록했어요. 익명으로 평균만 봅니다.');
});

function renderLog() {
  const v = verifyLog();
  $('#integrity').innerHTML = v.ok ? '<span class="badge badge--normal">지문 일치</span>' : `<span class="badge badge--block">${v.at}번째 줄부터 변조 의심</span>`;
  const rows = getLog().slice(-50).reverse();
  $('#log').innerHTML = rows.map((r) => `<tr>
    <td class="num">${fmt(r.at)}</td><td class="num">${esc(r.complaintId || '—')}</td>
    <td>${r.fromStage ? stageBadge(r.fromStage) : '—'}</td><td>${r.toStage ? stageBadge(r.toStage) : '—'}</td>
    <td>${esc(r.action)}${r.choice ? ` · ${esc(r.choice)}` : ''}</td>
    <td>${esc(r.reason || '-')}</td><td>${esc(r.provider || '')}</td>
  </tr>`).join('') || '<tr><td colspan="7" class="muted">이력이 없습니다.</td></tr>';
}

const tag = (r) => (r.live ? '<span class="badge badge--live">실시간</span>' : `<span class="badge badge--demo">시연 값</span> <span class="small muted">${esc(r.reason || '')}${r.detail ? ` · ${esc(r.detail)}` : ''}</span>`);

async function renderLawmaking() {
  try {
    const r = await api('/api/lawmaking?q=민원');
    const rows = r.live ? r.items : r.demo;
    $('#lawmaking').innerHTML = `<div class="row" style="margin-bottom:10px">${tag(r)}</div>` + (rows.length
      ? rows.map((i) => `<div class="notice-card"><b>${esc(i.lsNm)}</b><span class="muted">${esc(i.asndOfiNm || '')} · ${esc(i.stYd || '')} ~ ${esc(i.edYd || '')}${i.status ? ` · ${esc(i.status)}` : ''}</span>${i.link ? `<a href="${esc(i.link)}" target="_blank" rel="noopener">원문 열기</a>` : ''}</div>`).join('')
      : '<p class="small muted">진행 중인 입법예고가 없습니다.</p>');
  } catch (e) {
    $('#lawmaking').innerHTML = `<p class="err">불러오지 못했습니다: ${esc(e.message)}</p>`;
  }
}

async function renderTrend() {
  try {
    const r = await api('/api/trend');
    if (r.live) { $('#trend').innerHTML = `<div class="row">${tag(r)}</div><pre class="small">${esc(JSON.stringify(r.raw, null, 2).slice(0, 800))}</pre>`; return; }
    $('#trend').innerHTML = `<div class="row" style="margin-bottom:10px">${tag(r)}</div>
      <ul class="kw">${r.demo.items.map((i) => `<li>${esc(i.label)} <span class="muted">${i.count}</span></li>`).join('')}</ul>`;
  } catch (e) {
    $('#trend').innerHTML = `<p class="err">불러오지 못했습니다: ${esc(e.message)}</p>`;
  }
}

async function renderConn() {
  try {
    const r = await api('/api/status');
    $('#conn').innerHTML = r.keys.map((k) => `<li><span class="conn__dot ${k.set ? 'is-on' : ''}" aria-hidden="true"></span><span><b>${esc(k.use)}</b><span class="muted small"> ${k.set ? `연결됨${k.from && k.from !== k.env ? ` (등록 이름: ${esc(k.from)})` : ''}` : '키 비어 있음 → 시연 값'}</span></span></li>`).join('');
  } catch (e) {
    $('#conn').innerHTML = `<li class="err">불러오지 못했습니다: ${esc(e.message)}</li>`;
  }
}

$('#reset').addEventListener('click', () => {
  if (!confirm('이 브라우저의 민원 목록을 가상 예시 10건으로 되돌릴까요? 판단 이력은 지우지 않습니다.')) return;
  seedIfEmpty(true);
  renderAll();
  snackbar('시연 데이터를 초기화했습니다.');
});

function renderInterim() {
  const rows = getComplaints().flatMap((c) => [...(c.interim || []).map((i) => ({ c, i })), ...(c.finalAnswer ? [{ c, i: { kind: '최종 답변', by: c.finalAnswer.dept, at: c.finalAnswer.at } }] : [])]).sort((a, b) => new Date(b.i.at) - new Date(a.i.at));
  $('#interim-rows').innerHTML = rows.length
    ? rows.map(({ c, i }) => `<tr><td><a href="/officer#${esc(c.id)}">${esc(c.id)}</a></td><td>${taped(safeTitleOf(c))}</td><td>${esc(i.kind)}</td><td>${i.by === AUTO_BY ? '<span class="badge badge--ai">필터(자동)</span>' : esc(i.kind === '최종 답변' ? i.by : '담당자')}</td><td>${fmt(i.at)}</td><td>${isoDay(dueOf(c))}${c.extension ? ' (연장)' : ''}</td><td>${i.reason ? esc(i.reason) : '—'}</td></tr>`).join('')
    : '<tr><td colspan="7" class="muted">아직 중간답변이 없습니다.</td></tr>';
}
function renderAll() { renderSwitch(); renderAI(); renderDue(); renderProtect(); renderLog(); renderInterim(); }
renderAll();
renderLawmaking();
renderTrend();
renderConn();
window.addEventListener('storage', renderAll);
