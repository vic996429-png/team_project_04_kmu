// 공유 저장소 — 여러 사람이 같은 민원·판단 이력을 보도록 서버 한곳에 둔다.
// 배포: Vercel Blob(비공개 저장소, 서울 icn1). BLOB_READ_WRITE_TOKEN 이 있을 때만 켜진다.
// 로컬·시험: 같은 꼴의 메모리 저장소(서버를 끄면 사라짐). SBF_SHARED=off 이면 공유를 끈다(브라우저 저장으로 동작).
// 한계: 시연용 구조다. 실제 도입 때는 구청 서버(새올 등)·DB로 옮기고, 접근 권한(민원인/담당자/관리자)을 나눈다.
import { readEnv } from './env.js';

const PATH = 'sbf/state.json';
const EMPTY = () => ({ v: 1, rev: 0, seeded: false, complaints: [], log: [], manual: false, burden: [], updatedAt: null });

export function backendName() {
  if (process.env.SBF_SHARED === 'off') return null;
  if (readEnv('BLOB_READ_WRITE_TOKEN').value) return 'blob';
  if (!process.env.VERCEL) return 'memory';
  return null;
}

// ── 메모리 저장소(로컬 시험용) ──
let mem = { state: EMPTY(), etag: '0' };
let memPhotos = new Map();
export function _resetMemory() { mem = { state: EMPTY(), etag: '0' }; memPhotos = new Map(); }

async function blobMod() { return import('@vercel/blob'); }
const token = () => readEnv('BLOB_READ_WRITE_TOKEN').value;

async function streamText(stream) {
  const chunks = [];
  const reader = stream.getReader();
  for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

// 읽기: { state, etag }. 같은 함수 인스턴스 안에서는 잠깐(TTL) 기억해 저장소 호출 수를 줄인다(무료 한도 보호)
let cache = null;
const TTL = 4000;
export async function load({ fresh = false } = {}) {
  const b = backendName();
  if (b === 'memory') return { state: structuredClone(mem.state), etag: mem.etag };
  if (!fresh && cache && Date.now() - cache.at < TTL) return { state: structuredClone(cache.state), etag: cache.etag };
  const { get } = await blobMod();
  const r = await get(PATH, { access: 'private', useCache: false, token: token() }).catch((e) => { if (/not.?found/i.test(e.message)) return null; throw e; });
  if (!r || r.statusCode !== 200) { const out = { state: EMPTY(), etag: null }; cache = { ...out, at: Date.now() }; return structuredClone(out); }
  const state = JSON.parse(await streamText(r.stream));
  // CDN 이 압축하면 약한 ETag(W/"…")로 오므로, 조건부 저장에는 강한 ETag 로 바꿔 쓴다
  const etag = String(r.blob.etag || r.headers.get('etag') || '').replace(/^W\//, '') || null;
  cache = { state, etag, at: Date.now() };
  return { state: structuredClone(state), etag };
}

// 쓰기: 읽은 뒤 바뀌지 않았을 때만(ifMatch) 저장 — 두 사람이 동시에 고치면 한쪽이 다시 읽고 다시 적용한다
export async function save(state, etag) {
  const b = backendName();
  if (b === 'memory') {
    if (etag !== mem.etag) { const e = new Error('conflict'); e.conflict = true; throw e; }
    mem = { state: structuredClone(state), etag: String(Number(mem.etag) + 1) };
    return mem.etag;
  }
  const { put } = await blobMod();
  try {
    const r = await put(PATH, JSON.stringify(state), {
      access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: Boolean(etag), // 처음 쓰는 사람만 만들 수 있게
      cacheControlMaxAge: 60, token: token(), ...(etag ? { ifMatch: etag } : {}),
    });
    cache = { state: structuredClone(state), etag: r.etag, at: Date.now() };
    return r.etag;
  } catch (e) {
    cache = null;
    if (/precondition|412|etag|conflict|already exists/i.test(`${e.name} ${e.message}`)) { const x = new Error('conflict', { cause: e }); x.conflict = true; throw x; }
    throw e;
  }
}

// ── 사진 ──
export async function putPhoto(pathname, buf) {
  if (backendName() === 'memory') { memPhotos.set(pathname, buf); return; }
  const { put } = await blobMod();
  await put(pathname, buf, { access: 'private', contentType: 'image/jpeg', addRandomSuffix: false, allowOverwrite: true, token: token() });
}
export async function getPhoto(pathname) {
  if (backendName() === 'memory') return memPhotos.get(pathname) || null;
  const { get } = await blobMod();
  const r = await get(pathname, { access: 'private', token: token() }).catch(() => null);
  if (!r || r.statusCode !== 200) return null;
  const chunks = [];
  const reader = r.stream.getReader();
  for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(Buffer.from(value)); }
  return Buffer.concat(chunks);
}

// ── 판단 이력 지문 사슬(브라우저 store.js 의 fnv 와 같은 계산 — 화면에서 그대로 검증) ──
export function fnv(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
export function chainAppend(log, entry) {
  const prev = log.length ? log[log.length - 1].hash : '00000000';
  const { seq, prev: _p, hash: _h, ...rest } = entry;
  const row = { seq: log.length + 1, at: rest.at || new Date().toISOString(), ...rest, prev };
  row.hash = fnv(prev + JSON.stringify({ ...row, hash: undefined }));
  log.push(row);
  return row;
}
export { EMPTY };
