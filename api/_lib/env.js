// 환경변수(키) 읽기 — 표준 이름이 비어 있으면 Vercel 에 실제로 등록된 다른 이름도 차례로 본다.
// [2026-12-03 점검] 배포 프로젝트에 키가 「CLAUDE_」「groq」「gemini」「law」「ordin」「qna」 같은 이름으로
// 등록돼 있어, 표준 이름만 읽던 코드에서는 AI·공공 API 가 한 번도 실제로 불리지 않았다. 두 이름을 모두 받는다.
// 키 값은 어디에도 내보내지 않는다. 어떤 이름에서 읽었는지만 알려 준다.

export const ENV_ALIASES = {
  CLAUDE_API_KEY: ['CLAUDE_API_KEY', 'CLAUDE_', 'CLAUDE', 'ANTHROPIC_API_KEY', 'claude'],
  GROQ_API_KEY: ['GROQ_API_KEY', 'GROQ', 'groq'],
  GEMINI_API_KEY: ['GEMINI_API_KEY', 'GEMINI', 'GOOGLE_API_KEY', 'gemini'],
  LAW_OC: ['LAW_OC', 'law', 'LAW', 'ordin'],
  LAWMAKING_OC: ['LAWMAKING_OC', 'lawmaking', 'LAWMAKING', 'law', 'LAW_OC'],
  DATA_GO_KR_KEY: ['DATA_GO_KR_KEY', 'qna', 'minwon2025', 'minwon2024', 'minwon2023', 'minwon2022', 'committee'],
};

/** @returns {{ value: string, from: string|null }} */
export function readEnv(name) {
  const names = ENV_ALIASES[name] || [name];
  for (const n of names) {
    const v = (process.env[n] || '').trim();
    if (v) return { value: v, from: n };
  }
  return { value: '', from: null };
}

export const env = (name) => readEnv(name).value;
