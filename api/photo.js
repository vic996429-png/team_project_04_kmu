// /api/photo — 민원 첨부 사진(공유 저장소의 비공개 영역)
// POST { id, photos: [dataURL(JPEG)...] } → 저장. 사진은 AI 로 보내지 않는다.
// GET  ?id=SB-…&n=1 → 사진 한 장(브라우저 캐시 1시간, 비공개)
import { send, readJson, reject } from './_lib/http.js';
import { backendName, putPhoto, getPhoto } from './_lib/shared.js';
import { rateLimit } from './_lib/limit.js';

const ID_RE = /^SB-[A-Z0-9-]{3,30}$/;
const MAX_ONE = 900 * 1024;

export default async function handler(req, res) {
  if (!backendName()) return send(res, 503, { shared: false });
  const q = new URL(req.url, 'http://x').searchParams;
  if (req.method === 'GET') {
    const id = q.get('id') || ''; const n = Number(q.get('n'));
    if (!ID_RE.test(id) || !(n >= 1 && n <= 3)) return send(res, 400, { error: '잘못된 요청' });
    const buf = await getPhoto(`sbf/photos/${id}/${n}.jpg`);
    if (!buf) return send(res, 404, { error: '사진 없음' });
    res.statusCode = 200;
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return res.end(buf);
  }
  if (req.method !== 'POST') return send(res, 405, { error: 'GET 또는 POST' });
  const lim = rateLimit(req, 'photo', { limit: 12, windowMs: 60_000 });
  if (!lim.ok) return reject(res, 429, '잠시 뒤 다시 올립니다', { retryAfter: lim.retryAfter });
  const body = await readJson(req, 3 * MAX_ONE + 4096);
  if (body.__tooLarge) return reject(res, 413, '사진이 너무 큽니다');
  const { id } = body; const photos = Array.isArray(body.photos) ? body.photos.slice(0, 3) : [];
  if (!ID_RE.test(id || '') || !photos.length) return send(res, 400, { error: '잘못된 요청' });
  let saved = 0;
  for (const [i, p] of photos.entries()) {
    const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(p));
    if (!m) continue;
    const buf = Buffer.from(m[1], 'base64');
    if (buf.length > MAX_ONE || buf[0] !== 0xff || buf[1] !== 0xd8) continue; // JPEG 만(브라우저에서 다시 그린 사진)
    await putPhoto(`sbf/photos/${id}/${i + 1}.jpg`, buf);
    saved += 1;
  }
  send(res, 200, { ok: true, saved });
}
