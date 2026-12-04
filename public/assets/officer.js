// 담당자 현황판 — 순화본·요약을 먼저 보여 주고 원문은 [원문 보기]로만 연다(기획서 3.1-6).
// 단계 확정·변경은 담당자만 하고, 모든 행동은 판단 이력에 덧붙인다.
import {
  dueDate, STAGES, CHANGE_REASONS, api, appendLog, decide, effectiveStage, esc, fmt, getComplaints, getComplaint,
  highlight, isManual, isOpenByDefault, safeTitleOf, seedIfEmpty, snackbar, ready, stageBadge, taped,
  ESC_STEPS, escalate, markObjection, getLog,
  OFFICER_KINDS, EXTEND_REASONS, NOT_EXTEND_REASONS, addInterim, dueOf, originalDue, maxExtendedDue, isoDay,
  AUTO_BY, deptOf, addFinalAnswer, statusOf, getPhotos,
} from './store.js';

await ready;
seedIfEmpty();
const $ = (s, el = document) => el.querySelector(s);
const TABS = [...STAGES, 'AI 미표시'];
let tab = '검토필요';
let selected = location.hash.slice(1) || null;

$('#manual-flag').hidden = !isManual();

const DOT = { 정상: 'normal', 검토필요: 'review', 차단후보: 'block', 'AI 미표시': 'none' };
function bucket(c) { return effectiveStage(c) || 'AI 미표시'; }

function renderTabs() {
  const all = getComplaints();
  $('#tabs').innerHTML = TABS.map((t) => {
    const n = all.filter((c) => bucket(c) === t).length;
    return `<button role="tab" aria-selected="${t === tab}" data-tab="${t}"><span class="dot dot--${DOT[t]}" aria-hidden="true"></span>${t}<span class="count">${n}</span></button>`;
  }).join('');
}

// 처리 기한까지 남은 날(달력 기준). 이미 확정한 민원은 표시하지 않는다
function dday(c) {
  if (c.officerStage) return '';
  const days = Math.ceil((new Date(dueOf(c)).setHours(23, 59, 59) - Date.now()) / 864e5);
  if (days < 0) return `<span class="badge badge--block">기한 ${-days}일 지남</span>`;
  if (days <= 2) return `<span class="badge badge--review">기한 D-${days}</span>`;
  return `<span class="badge">기한 D-${days}</span>`;
}

function renderList() {
  const q = ($('#q')?.value || '').trim().toLowerCase();
  const order = $('#sort')?.value || 'due';
  let items = getComplaints().filter((c) => bucket(c) === tab)
    .filter((c) => !q || `${c.id} ${safeTitleOf(c)} ${c.summary || ''}`.toLowerCase().includes(q));
  items = [...items].sort((a, b) => (new Date(a.createdAt) - new Date(b.createdAt)) * (order === 'new' ? -1 : 1));
  if (!items.length) { $('#list').innerHTML = `<li class="empty">${esc(tab)} 민원이 없습니다.</li>`; return; }
  $('#list').innerHTML = items.map((c) => `
    <li class="item" role="option" tabindex="0" aria-selected="${c.id === selected}" data-id="${esc(c.id)}">
      <span class="item__stage stage--${DOT[bucket(c)]}"><span class="dot dot--${DOT[bucket(c)]}" aria-hidden="true"></span>${esc(bucket(c))}</span>
      <div class="item__main">
        <div class="item__title">${taped(safeTitleOf(c))}</div>
        <div class="item__sum">${taped(c.summary || '(AI 요약 없음 — 원문 확인 필요)')}</div>
      </div>
      <div class="item__side">
        <span class="item__date">${fmt(c.createdAt)}</span>
        <span class="pill">${c.officerStage ? '확정' : '확인 전'}</span>
        ${c.real ? '<span class="pill">실제 공개 민원</span>' : c.seed ? '<span class="pill">가상 예시</span>' : ''}
      </div>
    </li>`).join('');
}

function aiLine(c) {
  if (c.manual) return '<span class="badge">AI 표시 중지 중 접수</span>';
  if (c.aiConsent === false) return '<span class="badge">민원인이 AI 살펴보기에 동의하지 않음</span>';
  if (c.aiError) return `<span class="badge badge--demo">AI 연결 실패</span> <span class="muted">${esc(c.aiError)}</span>`;
  if (c.seed) return `${stageBadge(c.aiStage)} <span class="badge badge--demo">시연 값</span> <span class="muted">기획서 표 2 판단 기준을 옮긴 값</span>`;
  if (c.demo) return `<span class="badge badge--demo">시연 값</span> <span class="muted">AI를 부르지 못함</span>`;
  return `${stageBadge(c.aiStage)} <span class="badge badge--live">실시간</span> <span class="muted">${esc(c.provider)} · ${esc(c.model)}</span>`;
}

function triedChips(c) {
  if (!c.tried?.length) return '';
  return `<div class="chips">${c.tried.map((t) => `<span class="badge ${t.ok ? 'badge--live' : 'badge--demo'}" title="${esc(t.detail || '')}">${esc(t.provider)} ${t.ok ? '답함' : esc(t.reason)}</span>`).join('')}</div>`;
}

function renderDetail() {
  const c = selected && getComplaint(selected);
  const box = $('#detail');
  if (!c) { box.innerHTML = '<p class="muted">왼쪽 목록에서 민원을 고르세요.</p>'; return; }
  const eff = effectiveStage(c);
  const aiTag = c.aiGenerated ? '<span class="badge badge--ai">AI가 만든 문장</span>' : (c.seed ? '<span class="badge badge--demo">가상 예시</span>' : '<span class="badge badge--demo">시연 값</span>');
  const terms = (c.lexiconHits || []).map((h) => h.term);
  // R4: AI 가 실제로 정상이라고 본 글만 원문을 바로 보여 준다(AI 실패·미표시는 가림)
  const open = isOpenByDefault(c);
  // R2: 열람 전에는 1차 목록 단어 원형 대신 유형과 개수만
  const byType = (c.lexiconHits || []).reduce((m, h) => (h.type ? { ...m, [h.type]: (m[h.type] || 0) + 1 } : m), {});
  const typeText = Object.entries(byType).map(([t, n]) => `${t} ${n}건`).join(' · ') || `${terms.length}건`;
  box.innerHTML = `
    <div class="d-head">
      <div class="d-meta">${fmt(c.createdAt)} 접수 · ${esc(c.id)} · ${esc(c.category)}</div>
      <div class="d-titlerow">
        <h2>${taped(safeTitleOf(c))}</h2>
        <div class="d-stages">
          ${stageBadge(eff || c.stage)}
          ${c.officerStage ? '<span class="pill pill--dark">담당자 확정</span>' : ''}
        </div>
      </div>
      ${c.guideShown ? `<p class="small muted">민원인: ${esc(c.citizenChoice)}</p>` : ''}
      ${c.real ? `<p class="small muted">실제 공개 민원 <a href="https://www.sb.go.kr/www/mayorhopeView.do?key=6660&amp;mylistync=N&amp;mayornoc=${esc(c.realNo)}" target="_blank" rel="noopener">${esc(c.realNo)}</a>을 줄여 옮긴 글 · 실제로는 감사담당관이 ${Math.round((new Date(c.realInterimAt) - new Date(c.createdAt)) / 60000).toLocaleString('ko-KR')}분 뒤 직접 중간답변 · 팀 검토 사유: ${esc(c.officerReason || '')}</p>` : ''}
    </div>

    ${c.softened && c.stage !== '정상' && (c.aiGenerated || c.seed) ? `<div class="blk"><div class="blk__top"><span>순화본</span><span>${c.aiGenerated ? 'AI가 만든 문장' : '가상 예시'}</span></div><p class="softened prose">${taped(c.softened)}</p></div>` : ''}
    ${c.summary ? `<div class="blk"><div class="blk__top"><span>핵심 요약</span><span>${c.aiGenerated ? 'AI가 만든 문장' : '가상 예시'}</span></div><p class="summary">${taped(c.summary)}</p></div>` : ''}

    ${c.stage ? `<div class="versus">
      <div><h3 class="versus__h">AI 판단 이유${c.stage ? ` · ${esc(c.stage)}` : ''}</h3><p>${esc(c.reason || '—')}</p></div>
      <div><h3 class="versus__h">정상 민원일 수 있는 근거</h3><p>${esc(c.normalReason || '—')}</p></div>
    </div>` : ''}

    <p class="d-foot small muted">1차 표현 목록: ${c.lexiconStage ? esc(c.lexiconStage) : '—'}${c.provider && !c.demo ? ` · 2차 AI: ${esc(c.provider)} · ${esc(c.model)}` : ''}</p>

    <div class="d-sec">
      <h3>원문</h3>
      ${/* 가림 기준은 AI 가 처음 표시한 단계 — 담당자가 정상으로 바꿔도, AI 표시가 없어도 가린 채 시작(H1·H2) */ ''}
      ${open
        ? `<p class="prose">${highlight(c.original, terms)}</p>`
        : `<div class="veil" id="veil">
            <div class="veil__bars" aria-hidden="true"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div>
            <div class="veil__cta"><button class="btn btn--sm btn--dark" id="reveal" type="button">원문 보기</button><span class="small muted">${c.stage ? '공격적 표현이 들어 있을 수 있습니다.' : 'AI 표시 없이 접수된 글이라 표현을 살펴보지 못했습니다.'} 열람 기록이 남습니다.</span></div>
          </div>`}
      ${c.firstText ? `<p class="small muted">민원인이 안내 창을 보고 고쳐 낸 글입니다(${esc(c.citizenChoice)}).</p>` : ''}
    </div>
    ${c.photoCount ? `<div class="d-sec">
      <h3>첨부 사진 <span class="badge">${c.photoCount}장</span></h3>
      ${getPhotos(c.id).length
        ? `<div class="veil veil--photo" id="pveil"><div class="veil__cta"><button class="btn btn--sm btn--dark" id="reveal-photo" type="button">사진 보기</button><span class="small muted">사진은 AI가 살펴보지 않았습니다. 열람 기록이 남습니다.</span></div></div>`
        : '<p class="small muted">민원인 브라우저의 저장 공간이 부족해 사진이 저장되지 않았습니다.</p>'}
    </div>` : ''}

    <details class="d-sec d-fold">
      <summary>판단 경로</summary>
      <div class="path">
        <div class="path__row"><span>1차 표현 목록</span><div class="row">${c.lexiconStage ? stageBadge(c.lexiconStage) : '—'} ${terms.length ? `<span class="muted" id="terms">${open ? terms.map(esc).join(', ') : `${esc(typeText)} · 단어는 원문 보기 뒤 표시`}</span>` : ''}</div></div>
        <div class="path__row"><span>2차 AI</span><div class="row">${aiLine(c)}</div></div>
        ${c.tried?.length ? `<div class="path__row"><span>AI 호출 순서</span>${triedChips(c)}</div>` : ''}
        <div class="path__row"><span>결합 규칙</span><span class="muted">두 결과가 같으면 그 단계, 다르면 검토필요</span></div>
      </div>
    </details>

    ${c.stage ? `<div class="d-sec">
      <h3>판단 근거 <span class="badge">답변참고문서 대조</span></h3>
      ${c.basis?.length
        ? `<ul class="basis">${c.basis.map((b) => `<li>${esc(b.doc)} ${esc(b.article)}</li>`).join('')}</ul>${c.basisNote ? `<p class="small muted">${esc(c.basisNote.replace(/\bB\d\b\s*/g, ''))}</p>` : ''}`
        : `<p class="small muted">${esc(c.real ? `실제 공개 민원 ${c.realNo} 실측(${c.measuredAt}) — 근거 조문 대조는 하지 않음` : c.seed ? '가상 예시라 근거 조문을 고르지 않음' : (c.basisNote || '근거 조문 없음 — 담당자 확인 필요'))}</p>`}
      ${c.basisDropped?.length ? `<p class="small err">AI가 고른 근거 중 답변참고문서에 없는 번호(${c.basisDropped.map(esc).join(', ')})는 뺐습니다.</p>` : ''}
    </div>` : ''}
    ${c.notices?.length ? `<div class="d-sec"><h3>서비스 운영 근거</h3><ul class="basis">${c.notices.map((b) => `<li>${esc(b.doc)} ${esc(b.article)} — ${esc(b.why)}</li>`).join('')}</ul></div>` : ''}

    <div class="d-sec decide">
      <h3>담당자 판단</h3>
      ${c.officerStage ? `<p class="small">${fmt(c.decidedAt)}에 <b>${esc(c.officerStage)}</b>(으)로 ${c.officerStage === c.stage ? '확정' : '변경'}함${c.officerReason ? ` — ${esc(c.officerReason)}` : ''}</p>` : ''}
      ${eff === '차단후보' && c.officerStage ? escalationHtml(c) : ''}
      ${c.objections?.length ? `<div class="notice-card"><b>민원인 소명 의견 — 다시 검토 필요</b>${c.objections.map((o) => `<span>${fmt(o.at)} · ${esc(o.text)}</span>`).join('')}</div>` : ''}
      <div class="row">
        ${c.stage ? `<button class="btn btn--dark" id="confirm" type="button">${esc(c.stage)}(으)로 확정</button>` : ''}
        <button class="btn btn--ghost" id="change" type="button">${c.stage ? '단계 변경' : '단계 정하기'}</button>
      </div>
      <form class="decide__form" id="change-form" hidden>
        <fieldset class="radios"><legend>바꿀 단계</legend>
          ${STAGES.map((s) => `<label><input type="radio" name="stage" value="${s}" ${s === eff ? 'checked' : ''}>${s}</label>`).join('')}
        </fieldset>
        <div class="field" style="margin:0">
          <label for="reason">사유</label>
          <select class="select" id="reason">${CHANGE_REASONS.map((r) => `<option>${r}</option>`).join('')}</select>
        </div>
        <div class="row"><button class="btn btn--dark" type="submit">저장</button><button class="btn" type="button" id="cancel">취소</button></div>
      </form>
    </div>
    ${interimHtml(c)}`;

  $('#reveal', box)?.addEventListener('click', () => {
    const v = $('#veil', box);
    v.classList.add('is-open');
    v.innerHTML = `<p class="small muted" style="margin:0 0 6px">제목: ${esc(c.title)}</p><p class="prose" style="margin:0">${highlight(c.original, terms)}</p>
      <div class="veil__cta"><button class="btn btn--sm" id="re-veil" type="button">다시 가리기</button></div>`;
    if ($('#terms', box)) $('#terms', box).textContent = terms.join(', ');
    appendLog({ complaintId: c.id, actor: '담당자', action: '원문 보기', aiStage: c.stage ?? null });
    $('#re-veil', box).addEventListener('click', () => { renderDetail(); $('#reveal', box)?.focus(); });
  });
  $('#reveal-photo', box)?.addEventListener('click', () => {
    const ps = getPhotos(c.id);
    $('#pveil', box).outerHTML = `<ul class="photo__list photo__list--view" aria-label="첨부 사진">${ps.map((p, i) => `<li><img src="${p.src}" alt="민원인 첨부 사진 ${i + 1}" width="${p.w}" height="${p.h}"></li>`).join('')}</ul>`;
    appendLog({ complaintId: c.id, actor: '담당자', action: '사진 보기', aiStage: c.stage ?? null });
  });
  bindEscalation(c, box);
  bindInterim(c, box);
  $('#confirm', box)?.addEventListener('click', () => { decide(c.id, c.stage, null); snackbar(`${c.stage}(으)로 확정했습니다.`); refresh(); });
  $('#change', box).addEventListener('click', () => { $('#change-form', box).hidden = false; });
  $('#cancel', box).addEventListener('click', () => { $('#change-form', box).hidden = true; });
  $('#change-form', box).addEventListener('submit', (e) => {
    e.preventDefault();
    const stage = $('input[name=stage]:checked', box)?.value;
    if (!stage) return;
    const reason = stage === c.stage ? null : $('#reason', box).value;
    decide(c.id, stage, reason);
    snackbar(stage === c.stage ? `${stage}(으)로 확정했습니다.` : `${stage}(으)로 변경했습니다.`);
    refresh();
  });
}

// ── 확정 이후 처리 단계 ─────────────────────────────
// 소명 기한(7일, [팀 설계안])이 지나거나 소명 검토가 끝나야 4단계를 열 수 있다 — 오분류가 고발로 이어지는 것을 막는다
const CONDUCTS = [
  '폭행·상해를 예고하거나 흉기 등 위험한 물건을 언급한 위협 (시행령 제4조①3호 가·나, 조례 제2조2호 가·다)',
  '성적 수치심을 주는 표현·성희롱 (조례 제2조2호 나)',
  '경멸적 표현으로 반복해 모욕 (조례 제2조2호 다)',
  '그 밖에 형사처벌 규정 위반이 의심되는 행위',
];
const L3_ACTIONS = ['담당자 분리(다른 담당자 배정)', '해당 민원 업무 일시 중단', '갈등조정 창구로 넘김'];
const L2_ITEMS = ['심리상담', '법률상담', '피해 치유를 위한 휴식 시간(부서장 즉시 결정 가능)', '의료비'];

function escLevel(c) { return Math.max(1, ...(c.escalation || []).map((e) => e.level)); }
function objectionState(c) {
  if (c.objectionClosed) return { done: true, text: `${fmt(c.objectionClosed.at)} · ${c.objectionClosed.how}` };
  const due = dueDate(c.decidedAt);
  const days = Math.ceil((due.setHours(23, 59, 59) - Date.now()) / 864e5);
  if (days < 0) return { done: true, text: '소명 기한이 지났습니다' };
  return { done: false, days, text: c.objections?.length ? '소명 의견이 들어와 다시 검토해야 합니다' : `소명 기한까지 D-${days} (주말 제외 7일, [팀 설계안])` };
}

function bundleText(c) {
  const log = getLog().filter((r) => r.complaintId === c.id);
  const L = [];
  L.push('[성북 안심 민원 필터] 근거 묶음 — 시제품(가상 민원)');
  L.push(`만든 시각: ${new Date().toLocaleString('ko-KR')}`);
  L.push('');
  L.push(`접수번호: ${c.id}`);
  L.push(`접수 시각: ${fmt(c.createdAt)} · 분야: ${c.category || '-'}`);
  L.push(`AI 단계: ${c.stage || '-'} (1차 표현 목록 ${c.lexiconStage || '-'} / 2차 AI ${c.aiStage || '-'})`);
  L.push(`AI 판단 이유: ${c.reason || '-'}`);
  L.push(`정상 민원일 수 있는 근거: ${c.normalReason || '-'}`);
  L.push(`담당자 확정: ${fmt(c.decidedAt)} · ${c.officerStage}${c.officerReason ? ` (${c.officerReason})` : ''}`);
  if (c.basis?.length) L.push(`판단 근거 조문: ${c.basis.map((b) => `${b.doc} ${b.article}`).join(', ')}`);
  L.push('');
  L.push('■ 민원 요지(AI 요약)');
  L.push(c.summary || '-');
  L.push('');
  L.push('■ 개인정보를 가린 글(공격적 표현 포함 — 열람 기록이 남음)');
  L.push(c.masked || c.original || '-');
  L.push('');
  L.push('■ 소명');
  L.push(c.objections?.length ? c.objections.map((o) => `${fmt(o.at)} · ${o.text}`).join('\n') : '제출된 소명 의견 없음');
  L.push(objectionState(c).text);
  L.push('');
  L.push('■ 처리 단계 기록');
  for (const e of c.escalation || []) {
    const st = ESC_STEPS.find((x) => x.level === e.level);
    L.push(`${fmt(e.at)} · ${e.level}단계 ${st?.name} (${st?.who}) — ${e.reason || ''}`);
  }
  L.push('');
  L.push('■ 판단 이력(덧붙이기 전용, 지문)');
  for (const r of log) L.push(`#${r.seq} ${fmt(r.at)} ${r.actor || ''} ${r.action}${r.reason ? ` — ${r.reason}` : ''} [${r.hash}]`);
  L.push('');
  L.push('※ 이 묶음은 사람의 판단을 돕는 기록일 뿐이며, 이 서비스는 고발·제재·이용 제한을 직접 하지 않습니다.');
  L.push('※ 원문·기록의 보유 기간과 수사기관 제출 방식은 법무·정보보호 검토가 필요합니다 [확인 필요].');
  return L.join('\n');
}

function escalationHtml(c) {
  const lv = escLevel(c);
  const ob = objectionState(c);
  const steps = ESC_STEPS.map((st) => {
    const rec = (c.escalation || []).filter((e) => e.level === st.level).at(-1);
    const done = st.level === 1 || !!rec;
    return `<li class="esc__step ${done ? 'is-done' : ''} ${st.level === lv + 1 ? 'is-next' : ''}">
      <span class="esc__n" aria-hidden="true">${done ? '✓' : st.level}</span>
      <div><b>${st.level}. ${st.name}</b><span class="esc__who">${esc(st.who)} · ${esc(st.basis)}</span>
      ${st.level === 1 ? `<span class="esc__rec">${fmt(c.decidedAt)} · 표현을 가린 채 처리, 처리 기한은 그대로, 민원인에게 이유 안내·소명 기회</span>` : ''}
      ${rec ? `<span class="esc__rec">${fmt(rec.at)} · ${esc(rec.reason || '')}</span>` : ''}</div>
    </li>`;
  }).join('');

  const l2 = `<form class="esc__form" id="esc2"><b>2단계 · 보호 지원 신청</b>
      <span class="small muted">조례 제7조 신청서에 붙일 근거 묶음을 함께 만듭니다. 휴식 시간은 부서장이 신청 없이 바로 정할 수 있어요(제8조②).</span>
      <fieldset class="checks"><legend class="sr-only">지원 항목</legend>${L2_ITEMS.map((t) => `<label><input type="checkbox" name="l2" value="${esc(t)}">${esc(t)}</label>`).join('')}</fieldset>
      <span class="err" id="esc2-err" role="alert"></span>
      <div class="row"><button class="btn btn--dark btn--sm" type="submit">보호 지원 신청 기록</button></div></form>`;

  const l3 = `<form class="esc__form" id="esc3"><b>3단계 · 기관 대응으로 넘기기</b>
      <span class="small muted">담당자 개인이 아니라 기관이 대응합니다. 부서 관리자가 정합니다.</span>
      <label class="small" for="esc3-act">조치</label>
      <select class="select select--sm" id="esc3-act">${L3_ACTIONS.map((t) => `<option>${esc(t)}</option>`).join('')}</select>
      <label class="check"><input type="checkbox" id="esc3-ok">부서 관리자가 확인했습니다(시제품: 확인 기록만 남김)</label>
      <span class="err" id="esc3-err" role="alert"></span>
      <div class="row"><button class="btn btn--dark btn--sm" type="submit">기관 대응으로 넘김 기록</button></div></form>`;

  const l4Gate = !ob.done
    ? `<div class="esc__gate"><b>4단계는 아직 열 수 없어요</b><span>${esc(ob.text)}. 소명이 끝나기 전에 고발 검토로 넘기면, AI·담당자의 오분류가 바로 법적 대응으로 이어질 수 있습니다.</span>
        <div class="row">${c.objections?.length ? '<button class="btn btn--sm" type="button" id="ob-review">소명 검토 완료 — 가림 유지</button>' : ''}
        <button class="btn btn--sm btn--ghost" type="button" id="ob-demo">시연: 소명 기한이 지난 것으로 보기</button></div></div>`
    : `<form class="esc__form" id="esc4"><b>4단계 · 기관장 고발 검토 요청</b>
      <span class="small muted">형사처벌 대상이 의심될 때만 씁니다. 고발 여부는 기관장이 정하고, 이 시스템은 요청과 근거만 기록합니다.</span>
      <label class="small" for="esc4-type">해당 행위</label>
      <select class="select select--sm" id="esc4-type"><option value="">고르세요</option>${CONDUCTS.map((t) => `<option>${esc(t)}</option>`).join('')}</select>
      <label class="check"><input type="checkbox" id="esc4-ok1">원문을 열어, 정당한 비판·징계 청구 같은 권리 행사가 아님을 확인했습니다</label>
      <label class="check"><input type="checkbox" id="esc4-ok2">부서 관리자와 2인이 함께 확인했습니다</label>
      <span class="err" id="esc4-err" role="alert"></span>
      <div class="row"><button class="btn btn--dark btn--sm" type="submit">고발 검토 요청 기록</button></div></form>`;

  const next = lv === 1 ? l2 : lv === 2 ? l3 : lv === 3 ? l4Gate : '<p class="small">4단계까지 기록했습니다. 이후 결정은 기관장 몫이며, 결과는 이 서비스 밖에서 처리됩니다.</p>';

  return `<div class="esc" aria-labelledby="esc-t">
    <div class="esc__head"><h3 class="esc__title" id="esc-t">확정 이후 처리 단계</h3><span class="small muted">단계마다 사람이 정해요. 시스템은 기록하고 근거를 묶어 줄 뿐, 고발·제재·이용 제한을 하지 않아요.</span></div>
    <ol class="esc__steps">${steps}</ol>
    <p class="small muted esc__ob">소명: ${esc(ob.text)}</p>
    ${next}
    <details class="esc__bundle" id="bundle"><summary>근거 묶음 보기 · 내려받기</summary>
      <p class="small err">공격적 표현이 들어 있습니다. 열면 판단 이력에 기록됩니다.</p>
      <pre id="bundle-text"></pre>
      <div class="row"><button class="btn btn--sm" type="button" id="bundle-copy">복사</button><button class="btn btn--sm" type="button" id="bundle-dl">.txt 내려받기</button></div>
    </details>
    <p class="small muted">반복·중복 민원의 종결 처리(민원처리법 제23조)는 이 서비스가 하지 않습니다. 필요하면 담당자가 기존 절차로 처리합니다.</p>
  </div>`;
}

function bindEscalation(c, box) {
  const done = (lv, reason, msg) => { escalate(c.id, lv, { reason }); snackbar(msg); refresh(); };
  $('#esc2', box)?.addEventListener('submit', (e) => {
    e.preventDefault();
    const items = [...box.querySelectorAll('input[name=l2]:checked')].map((i) => i.value);
    if (!items.length) { $('#esc2-err', box).textContent = '지원 항목을 하나 이상 고르세요.'; return; }
    done(2, `보호 지원 신청: ${items.join(', ')}`, '보호 지원 신청을 기록했습니다.');
  });
  $('#esc3', box)?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!$('#esc3-ok', box).checked) { $('#esc3-err', box).textContent = '부서 관리자 확인에 표시해 주세요.'; return; }
    done(3, `기관 대응: ${$('#esc3-act', box).value}`, '기관 대응으로 넘긴 것을 기록했습니다.');
  });
  $('#esc4', box)?.addEventListener('submit', (e) => {
    e.preventDefault();
    const t = $('#esc4-type', box).value;
    const err = !t ? '해당 행위를 고르세요.' : !$('#esc4-ok1', box).checked ? '권리 행사가 아님을 원문으로 확인했는지 표시해 주세요.' : !$('#esc4-ok2', box).checked ? '2인 확인에 표시해 주세요.' : '';
    if (err) { $('#esc4-err', box).textContent = err; return; }
    done(4, `고발 검토 요청: ${t}`, '기관장 고발 검토 요청을 기록했습니다.');
  });
  $('#ob-review', box)?.addEventListener('click', () => { markObjection(c.id, '소명 검토 완료 — 가림 유지'); snackbar('소명 검토 완료를 기록했습니다.'); refresh(); });
  $('#ob-demo', box)?.addEventListener('click', () => { markObjection(c.id, '(시연) 소명 기한 경과로 처리'); snackbar('시연용으로 소명 기한이 지난 것으로 기록했습니다.'); refresh(); });
  const bundle = $('#bundle', box);
  bundle?.addEventListener('toggle', () => {
    if (!bundle.open || bundle.dataset.logged) return;
    bundle.dataset.logged = '1';
    appendLog({ complaintId: c.id, actor: '담당자', action: '근거 묶음 열람' });
    $('#bundle-text', box).textContent = bundleText(c);
  });
  $('#bundle-copy', box)?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('#bundle-text', box).textContent); snackbar('근거 묶음을 복사했습니다.'); } catch { snackbar('복사하지 못했습니다. 직접 선택해 복사해 주세요.'); }
  });
  $('#bundle-dl', box)?.addEventListener('click', () => {
    const blob = new Blob([$('#bundle-text', box).textContent], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `evidence_${c.id}.txt`; a.hidden = true;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
}

// ── 중간답변·최종 답변 ─────────────────────
// 접수 확인과 기한 임박 안내는 필터가 자동으로 보낸다. 담당자는 연장(법정 사유·예정일)과 최종 답변만 정한다.
const shortReason = (r) => String(r || '').replace(/\s*\(.*\)$/, '').replace(/인 경우$|한 경우$/, '');
function extDraft(reason, due) {
  return `안녕하십니까? 보내주신 민원은 ${shortReason(reason)} 사유로 처리기간을 한 차례 연장합니다. 처리완료 예정일은 ${due || '(예정일을 고르세요)'}입니다. 그때까지 결과를 답변드리겠습니다.`;
}
function interimHtml(c) {
  const list = c.interim || [];
  const od = originalDue(c);
  const ext = c.extension;
  const minD = new Date(od); minD.setDate(minD.getDate() + 1);
  const done = !!c.finalAnswer;
  return `<div class="d-sec interim" aria-labelledby="interim-t">
    <h3 id="interim-t">민원인 안내 · 답변 <span class="pill">${esc(statusOf(c))}</span></h3>
    <p class="small muted">처리 부서 ${esc(deptOf(c))} · 처리 기한 ${isoDay(od)}${ext ? ` → <b>연장 ${esc(ext.due)}</b>` : ''}. 접수 확인과 기한 임박 안내는 <b>필터가 자동으로</b> 보냈어요. 거친 표현이 있는 민원도 같은 말투로 응대합니다.</p>
    ${c.needsExtensionCheck && !done && !ext ? `<div class="notice-card"><b>기한 임박</b><span>필터가 민원인에게 진행 안내를 보냈어요. 기한(${isoDay(od)}) 안에 답변하기 어렵다면 아래에서 연장 사유와 예정일을 정하세요.</span></div>` : ''}
    ${list.length ? `<ol class="interim__list">${list.map((i) => `<li><span class="pill ${i.by === AUTO_BY ? 'pill--auto' : ''}">${esc(i.kind)}</span> <span class="small muted">${fmt(i.at)} · ${esc(i.by || '담당자')}</span>${i.due ? ` <span class="small">· 예정일 ${esc(i.due)}</span>` : ''}<p>${esc(i.text)}</p>${i.reason ? `<p class="small muted">연장 사유: ${esc(i.reason)}</p>` : ''}</li>`).join('')}</ol>` : ''}
    ${done ? `<div class="final"><b>최종 답변 · ${fmt(c.finalAnswer.at)} · ${esc(c.finalAnswer.dept)}</b><p class="prose">${esc(c.finalAnswer.text)}</p></div>` : `
    <details class="interim__new"><summary>처리기간 연장 통지 / 진행 안내 보내기</summary>
    <form id="interim-form" class="interim__form">
      <fieldset class="radios"><legend class="sr-only">중간답변 종류</legend>
        ${OFFICER_KINDS.map((k) => `<label><input type="radio" name="ikind" value="${k}" ${k === (ext ? '처리 진행 안내' : '처리기간 연장 통지') ? 'checked' : ''} ${k === '처리기간 연장 통지' && ext ? 'disabled' : ''}>${k}${k === '처리기간 연장 통지' && ext ? ' (이미 한 차례 연장함)' : ''}</label>`).join('')}
      </fieldset>
      <div class="interim__ext" ${ext ? 'hidden' : ''}>
        <label class="small" for="ireason">연장 사유 (시행령 제21조제1항)</label>
        <select class="select select--sm" id="ireason">${EXTEND_REASONS.map((r) => `<option>${esc(r)}</option>`).join('')}</select>
        <label class="small" for="idue">처리완료 예정일</label>
        <input class="input" type="date" id="idue" min="${isoDay(minD)}" max="${isoDay(maxExtendedDue(c))}">
        <p class="small err">${esc(NOT_EXTEND_REASONS)}는 연장 사유가 될 수 없습니다(제21조제2항). 확정 이후 「담당자 분리」를 했다면 새 담당자가 원래 기한 안에 처리합니다.</p>
      </div>
      <label class="small" for="itext">민원인에게 보낼 내용 <span class="badge badge--ai">필터가 쓴 초안</span></label>
      <textarea class="textarea" id="itext" rows="3" maxlength="1000">${esc(ext ? '안녕하십니까? 보내주신 민원은 담당 부서에서 검토하고 있으며, 예정일까지 답변드리겠습니다.' : extDraft(EXTEND_REASONS[0], ''))}</textarea>
      <span class="err" id="interim-err" role="alert"></span>
      <div class="row"><button class="btn btn--dark btn--sm" type="submit">보내기</button></div>
    </form></details>
    <form id="final-form" class="interim__form final-form">
      <label class="small" for="ftext"><b>최종 답변</b> (보내면 민원인 화면이 「완료(답변)」로 바뀝니다)</label>
      <textarea class="textarea" id="ftext" rows="4" maxlength="3000">1. 우리 구정에 관심을 주셔서 감사합니다.
2. 귀하의 민원은 「${esc(c.summary || '')}」 사항으로 이해됩니다.
3. </textarea>
      <span class="err" id="final-err" role="alert"></span>
      <div class="row"><button class="btn btn--dark btn--sm" type="submit">최종 답변 보내기</button></div>
    </form>`}
  </div>`;
}
function bindInterim(c, box) {
  const form = $('#interim-form', box);
  if (form) {
    const ext = $('.interim__ext', box);
    const draft = () => { if (form.querySelector('input[name=ikind]:checked')?.value === '처리기간 연장 통지') $('#itext', box).value = extDraft($('#ireason', box).value, $('#idue', box).value); };
    form.addEventListener('change', (e) => {
      if (e.target.name === 'ikind') {
        ext.hidden = e.target.value !== '처리기간 연장 통지';
        $('#itext', box).value = e.target.value === '처리기간 연장 통지' ? extDraft($('#ireason', box).value, $('#idue', box).value) : '안녕하십니까? 보내주신 민원은 담당 부서에서 검토하고 있으며, 처리 기한 안에 답변드리겠습니다.';
      }
      if (e.target.id === 'ireason' || e.target.id === 'idue') draft();
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const kind = form.querySelector('input[name=ikind]:checked')?.value;
      const r = addInterim(c.id, { kind, text: $('#itext', box).value, reason: $('#ireason', box)?.value, due: $('#idue', box)?.value });
      if (!r.ok) { $('#interim-err', box).textContent = r.error; return; }
      snackbar(`${kind}을(를) 보냈습니다. 민원인 「내 민원」 화면에 바로 보입니다.`);
      refresh();
    });
  }
  $('#final-form', box)?.addEventListener('submit', (e) => {
    e.preventDefault();
    const r = addFinalAnswer(c.id, $('#ftext', box).value);
    if (!r.ok) { $('#final-err', box).textContent = r.error; return; }
    snackbar('최종 답변을 보냈습니다. 민원인 화면이 「완료(답변)」로 바뀌었습니다.');
    refresh();
  });
}

function refresh() {
  // 고른 민원이 없으면 지금 탭의 첫 민원을 연다
  if (!selected || !getComplaint(selected)) selected = getComplaints().find((c) => bucket(c) === tab)?.id || null;
  renderTabs(); renderList(); renderDetail();
}

$('#q').addEventListener('input', renderList);
$('#sort').addEventListener('change', renderList);
$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (!b) return;
  tab = b.dataset.tab;
  selected = getComplaints().find((c) => bucket(c) === tab)?.id || null;
  refresh();
});
function pick(el) {
  selected = el.dataset.id;
  history.replaceState(null, '', `#${selected}`);
  renderList(); renderDetail();
  if (matchMedia('(max-width: 767px)').matches) $('#detail').scrollIntoView({ behavior: 'smooth' });
}
$('#list').addEventListener('click', (e) => { const el = e.target.closest('[data-id]'); if (el) pick(el); });
$('#list').addEventListener('keydown', (e) => {
  const move = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[e.key];
  if (move) {
    e.preventDefault();
    const els = [...document.querySelectorAll('#list [data-id]')];
    const i = els.indexOf(e.target.closest('[data-id]'));
    els[Math.max(0, Math.min(els.length - 1, i + move))]?.focus();
    return;
  }
 const el = e.target.closest('[data-id]'); if (el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(el); } });

// 선택된 민원이 있으면 그 탭을 연다
if (selected && getComplaint(selected)) tab = bucket(getComplaint(selected));
refresh();
window.addEventListener('storage', refresh); // 다른 탭에서 접수하면 바로 반영
// 공유 저장소: 다른 사람이 접수·처리하면 목록을 다시 그린다(입력 중인 상세 화면은 건드리지 않음)
window.addEventListener('sbf:sync', () => {
  const typing = document.activeElement?.closest?.('#detail') && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
  if (typing) { renderTabs(); renderList(); } else refresh();
});
