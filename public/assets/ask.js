// 「물어보기」 안내 챗봇 — 모든 화면 오른쪽 아래. 답은 답변참고문서 내용으로만(/api/ask).
// 대화는 화면을 닫으면 사라진다(서버·브라우저 저장 없음).
(() => {
  const SUGGEST = [
    '차단후보로 표시되면 그대로 제출할 수 있나요?',
    '처리 기한은 며칠인가요?',
    '구청을 강하게 비판해도 걸리나요?',
    '제 개인정보는 어떻게 처리되나요?',
    'AI를 쓴다는 걸 어떻게 알려 주나요?',
    '차단이 확정되면 이의를 제기할 수 있나요?',
    '담당자는 순화본만 보고 처리하나요?',
    '담당자가 AI 판단을 바꾸면 기록이 남나요?',
    '담당 공무원은 어떻게 보호받나요?',
    'AI가 잘못 판단하면 멈출 수 있나요?',
    '악성 민원으로 확정되면 그다음엔 어디까지 가나요?',
    '처리가 늦어지면 중간답변을 받을 수 있나요?',
  ];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function mount() {
    if (document.getElementById('ask-fab')) return;
    const fab = document.createElement('button');
    fab.id = 'ask-fab'; fab.type = 'button'; fab.className = 'ask-fab';
    fab.setAttribute('aria-expanded', 'false'); fab.setAttribute('aria-controls', 'ask-panel');
    fab.innerHTML = '<span aria-hidden="true">?</span> 물어보기';

    const panel = document.createElement('section');
    panel.id = 'ask-panel'; panel.className = 'ask'; panel.hidden = true;
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-labelledby', 'ask-title');
    panel.innerHTML = `
      <div class="ask__head">
        <div><h2 id="ask-title">물어보기</h2><p>참고 문서(법령·조례·운영 기준)에 있는 내용으로만 답해요.</p></div>
        <button type="button" class="ask__close" aria-label="물어보기 닫기">×</button>
      </div>
      <div class="ask__log" id="ask-log" aria-live="polite">
        <div class="ask__msg ask__msg--bot"><p>궁금한 점을 적거나 아래 질문을 눌러 보세요. 답마다 근거 문서를 붙여 드려요.</p></div>
        <div class="ask__chips" id="ask-chips">${SUGGEST.map((q) => `<button type="button" class="ask__chip">${esc(q)}</button>`).join('')}</div>
      </div>
      <form class="ask__form" id="ask-form">
        <label for="ask-input" class="sr-only">질문</label>
        <input id="ask-input" class="input" maxlength="300" autocomplete="off" placeholder="예: 그대로 제출해도 접수되나요?">
        <button class="btn btn--dark" type="submit">보내기</button>
      </form>
      <p class="ask__foot">실제 이름·연락처는 적지 마세요(적으면 ***로 가려요). 답은 참고용이며, 최종 판단은 담당 공무원이 해요.</p>`;
    document.body.append(fab, panel);

    const log = panel.querySelector('#ask-log');
    const input = panel.querySelector('#ask-input');
    const open = (on) => {
      panel.hidden = !on; fab.setAttribute('aria-expanded', String(on)); fab.hidden = on;
      if (on) input.focus(); else fab.focus();
    };
    fab.addEventListener('click', () => open(true));
    panel.querySelector('.ask__close').addEventListener('click', () => open(false));
    panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') open(false); });

    const add = (cls, html) => {
      const d = document.createElement('div');
      d.className = `ask__msg ${cls}`; d.innerHTML = html; log.append(d);
      log.scrollTop = log.scrollHeight; return d;
    };
    const srcHtml = (s) => `<details class="ask__src"><summary><b>${esc(s.doc)}</b> · ${esc(s.heading)}</summary><p>${esc(s.excerpt)}${s.excerpt.length >= 600 ? '…' : ''}</p>${s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">원문 열기</a>` : ''}</details>`;

    let busy = false;
    async function ask(q) {
      q = q.trim(); if (!q || busy) return;
      busy = true; input.value = '';
      panel.querySelector('#ask-chips')?.remove();
      add('ask__msg--me', `<p>${esc(q)}</p>`);
      const wait = add('ask__msg--bot', '<p class="ask__wait">문서를 찾아보는 중…</p>');
      try {
        const r = await fetch('/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q }) });
        const j = await r.json();
        if (!r.ok || !j.ok) throw new Error(j.error || `HTTP ${r.status}`);
        const tag = j.mode === 'ai'
          ? `<span class="badge badge--ai">AI가 만든 답변</span>`
          : j.mode === 'search' ? '<span class="badge badge--demo">문서 원문</span>' : '';
        const pii = j.pii?.length ? `<p class="ask__note">${esc(j.pii.join('·'))}은(는) ***로 가린 뒤 처리했어요.</p>` : '';
        wait.innerHTML = `${tag}<p>${esc(j.answer)}</p>${pii}${j.sources?.length ? `<div class="ask__srcs"><span class="ask__srclabel">근거 문서</span>${j.sources.map(srcHtml).join('')}</div>` : ''}`;
      } catch (e) {
        wait.innerHTML = `<p class="err">답을 받지 못했어요: ${esc(e.message)}. 잠시 뒤 다시 물어봐 주세요.</p>`;
      } finally {
        busy = false; log.scrollTop = log.scrollHeight; input.focus();
      }
    }
    panel.addEventListener('click', (e) => { const c = e.target.closest('.ask__chip'); if (c) ask(c.textContent); });
    panel.querySelector('#ask-form').addEventListener('submit', (e) => { e.preventDefault(); ask(input.value); });
    // 다른 화면에서 「물어보기」를 바로 열 수 있게
    document.querySelectorAll('[data-ask]').forEach((b) => b.addEventListener('click', () => { open(true); if (b.dataset.ask) ask(b.dataset.ask); }));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
