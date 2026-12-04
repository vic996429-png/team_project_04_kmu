// 내 민원 — 민원인이 자기 글의 처리 과정을 본다(성북구 「구청장에게 바란다」의 「내가 쓴 글」 구조를 따름).
// 내부 단계(정상·검토필요·차단후보)는 보여 주지 않는다. 표현을 가린 채 처리하기로 확정됐을 때만 그 사실과 소명 방법을 알린다.
import {
  esc, fmt, isoDay, getComplaints, getComplaint, seedIfEmpty, snackbar, ready, isMine, safeTitleOf, taped,
  dueOf, deptOf, getPhotos, statusOf, statusStep, STATUS_STEPS, AUTO_BY, addObjection, effectiveStage, originalDue,
} from './store.js';

await ready;
seedIfEmpty();
const $ = (s, el = document) => el.querySelector(s);
const OBJECTION_DAYS = 7; // [팀 설계안]

function photosHtml(c) {
  if (!c.photoCount) return '';
  const ps = getPhotos(c.id);
  if (!ps.length) return '<p class="small muted">사진은 저장 공간이 부족해 함께 접수되지 않았어요.</p>';
  return `<ul class="photo__list photo__list--view" aria-label="첨부한 사진">${ps.map((p, i) => `<li><img src="${p.src}" alt="첨부 사진 ${i + 1}" width="${p.w}" height="${p.h}" loading="lazy"></li>`).join('')}</ul>`;
}

function rows() {
  const mine = getComplaints().filter(isMine);
  $('#my-rows').innerHTML = mine.length
    ? mine.map((c) => `<tr><td>${esc(c.id)}</td><td><a href="#${esc(c.id)}">${esc(c.title || safeTitleOf(c))}</a></td><td>${isoDay(new Date(c.createdAt))}</td><td><span class="st st--${statusStep(c)}">${esc(statusOf(c))}</span></td></tr>`).join('')
    : '<tr><td colspan="4" class="muted">아직 낸 민원이 없어요. <a href="/write">민원 쓰기</a>에서 내 보거나, 아래 시연용 예시를 눌러 보세요.</td></tr>';
}

function stepTimes(c) {
  const receipt = (c.interim || []).find((i) => i.kind === '접수 확인');
  const firstHuman = [(c.decidedAt), ...(c.interim || []).filter((i) => i.by !== AUTO_BY).map((i) => i.at)].filter(Boolean).sort()[0];
  return [c.createdAt, receipt?.at, firstHuman, c.finalAnswer?.at];
}

function block(title, rows, body) {
  return `<section class="reply"><h3>${esc(title)}</h3><table class="reply__meta"><tbody>
    ${rows.map(([k, v]) => `<tr><th scope="row">${esc(k)}</th><td>${v}</td></tr>`).join('')}
    <tr><th scope="row">내용</th><td class="reply__body">${esc(body)}</td></tr></tbody></table></section>`;
}

function detail(id) {
  const box = $('#detail');
  const c = getComplaint(id);
  if (!c) { box.innerHTML = '<p class="err">그 접수번호의 민원이 없어요.</p>'; return; }
  const step = statusStep(c);
  const times = stepTimes(c);
  const masked = c.officerStage === '차단후보' || (effectiveStage(c) === '차단후보' && c.officerStage);
  const objDeadline = c.decidedAt ? new Date(new Date(c.decidedAt).getTime() + OBJECTION_DAYS * 864e5) : null;
  const canObject = masked && !c.finalAnswer && objDeadline && Date.now() < objDeadline;
  box.innerHTML = `
    <h2 id="detail-t" class="sr-only">민원 처리 과정</h2>
    <table class="post"><tbody>
      <tr><th scope="row">민원 번호</th><td>${esc(c.id)}</td></tr>
      <tr><th scope="row">제목</th><td>${esc(c.title || safeTitleOf(c))}</td></tr>
      <tr><th scope="row">작성일시</th><td>${fmt(c.createdAt)}</td></tr>
      <tr><th scope="row">답변여부</th><td><span class="st st--${step}">${esc(statusOf(c))}</span></td></tr>
      <tr><th scope="row">처리부서</th><td>${esc(deptOf(c))}</td></tr>
      <tr><th scope="row">처리 기한</th><td>${isoDay(dueOf(c))}${c.extension ? ` <span class="small">(원래 ${isoDay(originalDue(c))}, 한 차례 연장)</span>` : ''}</td></tr>
    </tbody></table>

    <ol class="steps" aria-label="처리 단계">
      ${STATUS_STEPS.map((s, i) => `<li class="${i < step ? 'is-done' : i === step ? 'is-now' : ''}"${i === step ? ' aria-current="step"' : ''}><span class="steps__dot" aria-hidden="true">${i < step || (i === step && i === 3) ? '✓' : i + 1}</span><b>${s}</b><span class="small muted">${times[i] ? fmt(times[i]) : '—'}</span></li>`).join('')}
    </ol>

    <details class="post__body"><summary>내가 쓴 내용${c.photoCount ? ` · 사진 ${c.photoCount}장` : ''}</summary><p class="prose">${esc(c.original || '')}</p>${photosHtml(c)}</details>
    ${masked ? `<div class="notice-card"><b>표현 일부를 가린 채 처리하고 있어요</b><span>민원은 그대로 접수됐고 처리 기한도 같아요. 거친 표현만 담당자 화면에서 가려졌어요. 이 결정에 의견이 있으면 ${objDeadline ? isoDay(objDeadline) : ''}까지 알려 주세요 [팀 설계안].</span></div>` : ''}
    ${canObject ? `<form class="objection" id="obj"><label for="obj-text" class="small">의견(소명)</label><textarea class="textarea" id="obj-text" rows="2" maxlength="500" placeholder="예: 화가 나서 쓴 표현이고, 요청은 도로 보수입니다."></textarea><div class="row"><button class="btn btn--sm btn--dark" type="submit">의견 보내기</button></div></form>` : ''}
    ${c.objections?.length ? `<p class="small">보낸 의견 ${c.objections.length}건 — 담당자가 다시 검토합니다.</p>` : ''}

    ${(c.interim || []).map((i) => block(i.by === AUTO_BY ? '중간답변 (자동)' : '중간답변', [
      ['부서명', i.by === AUTO_BY ? `${esc(i.dept || deptOf(c))} <span class="small muted">· 안심 민원 필터가 대신 보냄</span>` : esc(i.dept || deptOf(c))],
      ['작성일시', fmt(i.at)],
      ['답변여부', `${esc(i.kind)}${i.due ? ` · 예정일 ${esc(i.due)}` : ''}`],
    ], i.text + (i.reason ? `\n(연장 사유: ${i.reason.replace(/\s*\(.*\)$/, '')})` : ''))).join('')}
    ${c.finalAnswer ? block('최종답변', [['부서명', esc(c.finalAnswer.dept)], ['작성일시', fmt(c.finalAnswer.at)], ['답변여부', '답변완료']], c.finalAnswer.text) : '<p class="small muted">최종 답변은 담당 부서가 처리 기한 안에 씁니다.</p>'}
  `;
  $('#obj', box)?.addEventListener('submit', (e) => {
    e.preventDefault();
    const t = $('#obj-text', box).value.trim();
    if (!t) return;
    addObjection(c.id, t);
    snackbar('의견을 보냈어요. 담당자가 다시 검토합니다.');
    detail(c.id);
  });
}

function show(id) {
  if (!id) return;
  history.replaceState(null, '', `#${id}`);
  detail(id);
  if (matchMedia('(max-width: 899px)').matches) $('#detail').scrollIntoView({ behavior: 'smooth' });
}
$('#lookup').addEventListener('submit', (e) => {
  e.preventDefault();
  const id = $('#lookup-id').value.trim().toUpperCase();
  if (!getComplaint(id)) { $('#lookup-err').textContent = '그 접수번호의 민원이 없어요.'; return; }
  $('#lookup-err').textContent = '';
  show(id);
});
document.querySelectorAll('[data-id]').forEach((b) => b.addEventListener('click', () => show(b.dataset.id)));
window.addEventListener('hashchange', () => detail(location.hash.slice(1)));
const reload = () => { rows(); if (location.hash && !document.activeElement?.closest('#detail form')) detail(location.hash.slice(1)); };
window.addEventListener('storage', reload);
window.addEventListener('sbf:sync', reload); // 공유 저장소에서 담당자가 답변하면 바로 반영
rows();
if (location.hash) detail(location.hash.slice(1));
else { const first = getComplaints().find(isMine); if (first) detail(first.id); }
