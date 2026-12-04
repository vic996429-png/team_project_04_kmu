// 공유 저장소(/api/state) — 메모리 저장소로 시험(배포에서는 Vercel Blob)
import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/state.js';
import { _resetMemory, fnv } from '../api/_lib/shared.js';

function call(method, body, url = '/api/state') {
  return new Promise((resolve) => {
    const req = { method, url, body, headers: {}, socket: {} };
    const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(s) { resolve({ status: this.statusCode, json: JSON.parse(s) }); } };
    handler(req, res);
  });
}
const verify = (log) => { let prev = '00000000'; for (const row of log) { if (row.prev !== prev || row.hash !== fnv(prev + JSON.stringify({ ...row, hash: undefined }))) return false; prev = row.hash; } return true; };
const C = (id, extra = {}) => ({ id, createdAt: '2026-12-04T00:00:00.000Z', title: 't', stage: '정상', ...extra });

test('공유 저장소: 처음 한 번만 시드, 두 사람의 변경이 합쳐지고 이력 사슬은 서버가 매김', async () => {
  _resetMemory();
  let r = await call('GET');
  assert.equal(r.json.shared, true); assert.equal(r.json.state.seeded, false);
  r = await call('POST', { ops: [{ t: 'init', complaints: [C('SB-DEMO-001')], log: [{ actor: '시연 데이터', action: 'AI 표시' }] }] });
  assert.equal(r.json.state.complaints.length, 1);
  r = await call('POST', { ops: [{ t: 'init', complaints: [C('SB-X-1'), C('SB-X-2')], log: [] }] });
  assert.equal(r.json.state.complaints.length, 1, '두 번째 시드는 무시');
  // A·B 가 각자 다른 민원을 넣고, 이력을 남긴다
  await call('POST', { ops: [{ t: 'put', c: C('SB-20261204-1111', { mine: true }), isNew: true }, { t: 'log', rows: [{ complaintId: 'SB-20261204-1111', actor: '민원인', action: '접수', seq: 99, hash: 'x' }] }] });
  r = await call('POST', { ops: [{ t: 'put', c: C('SB-20261204-2222'), isNew: true }, { t: 'log', rows: [{ complaintId: 'SB-20261204-2222', actor: '민원인', action: '접수' }] }] });
  const st = r.json.state;
  assert.equal(st.complaints.length, 3);
  assert.equal(st.complaints.find((c) => c.id === 'SB-20261204-1111').mine, undefined, 'mine 은 서버에 두지 않음');
  assert.deepEqual(st.log.map((l) => l.seq), [1, 2, 3]);
  assert.ok(verify(st.log), '지문 사슬 검증');
  // 같은 번호로 다른 사람이 접수하면 새 번호
  r = await call('POST', { ops: [{ t: 'put', c: C('SB-20261204-2222', { createdAt: '2026-12-04T01:00:00.000Z' }), isNew: true }, { t: 'log', rows: [{ complaintId: 'SB-20261204-2222', action: '접수' }] }] });
  assert.equal(r.json.idMap['SB-20261204-2222'], 'SB-20261204-2222-2');
  assert.equal(r.json.state.log.at(-1).complaintId, 'SB-20261204-2222-2');
  // 담당자 판단은 기존 민원에 합쳐짐
  r = await call('POST', { ops: [{ t: 'put', c: { ...C('SB-20261204-1111'), officerStage: '정상' } }] });
  assert.equal(r.json.state.complaints.find((c) => c.id === 'SB-20261204-1111').officerStage, '정상');
  // 바뀐 것이 없으면 same
  r = await call('GET', undefined, `/api/state?rev=${r.json.rev}`);
  assert.equal(r.json.same, true);
});

test('공유 저장소: 초기화는 코드가 맞을 때만, 이력은 지우지 않음', async () => {
  _resetMemory();
  process.env.SBF_RESET_CODE = '4242';
  await call('POST', { ops: [{ t: 'init', complaints: [C('SB-DEMO-001')], log: [{ action: 'AI 표시' }] }] });
  await call('POST', { ops: [{ t: 'put', c: C('SB-20261204-3333'), isNew: true }] });
  let r = await call('POST', { ops: [{ t: 'reset', code: '0000', complaints: [C('SB-DEMO-001')], log: [{ action: '시연 데이터 초기화' }] }] });
  assert.equal(r.status, 403);
  r = await call('POST', { ops: [{ t: 'reset', code: '4242', complaints: [C('SB-DEMO-001')], log: [{ action: '시연 데이터 초기화' }] }] });
  assert.equal(r.json.state.complaints.length, 1);
  assert.equal(r.json.state.log.length, 2);
  assert.ok(verify(r.json.state.log));
  delete process.env.SBF_RESET_CODE;
});

test('공유 저장소: 잘못된 번호·빈 요청은 거절', async () => {
  _resetMemory();
  let r = await call('POST', { ops: [] });
  assert.equal(r.status, 400);
  r = await call('POST', { ops: [{ t: 'put', c: { id: '../../x' } }] });
  assert.deepEqual(r.json.skipped, ['put:id']);
});
