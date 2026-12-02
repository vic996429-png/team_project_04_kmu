// 요청 횟수 제한 — AI 를 부르는 API(/api/classify, /api/ask)가 반복 호출로 비용·지연을 키우지 않게 한다.
// 한계: 서버 인스턴스마다 따로 센다(Vercel 함수는 여러 개가 뜰 수 있음). 실제 도입 때는 공용 저장소(예: Redis)로 옮긴다.
// 민원 「접수」를 막는 장치가 아니다 — 분류(AI 표시)만 잠시 미루고, 화면은 표현 목록 결과로 접수를 이어 간다.
const buckets = new Map();

export function clientKey(req) {
  const fwd = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.headers?.['x-real-ip'] || req.socket?.remoteAddress || 'unknown';
}

/**
 * @returns {{ ok: true } | { ok: false, retryAfter: number }}
 */
export function rateLimit(req, name, { limit, windowMs }) {
  const now = Date.now();
  const key = `${name}:${clientKey(req)}`;
  const hits = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) {
    buckets.set(key, hits);
    return { ok: false, retryAfter: Math.ceil((windowMs - (now - hits[0])) / 1000) };
  }
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 5000) for (const [k, v] of buckets) if (!v.some((t) => now - t < windowMs)) buckets.delete(k);
  return { ok: true };
}

export const LIMITS = {
  classify: { limit: 15, windowMs: 60_000 }, // 1분에 15건 [팀 설계안]
  ask: { limit: 20, windowMs: 60_000 },      // 1분에 20건 [팀 설계안]
};
