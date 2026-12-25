// Supabase 연결 정보 — 대시보드 → Project Settings → API 에서 복사
// 이 두 값은 공개되어도 괜찮은 값입니다 (권한은 DB의 RLS 규칙이 지킵니다).
// ⚠️ service_role / secret 키는 절대 여기에 넣지 마세요.
window.SITE_CONFIG = {
  supabaseUrl: "https://bljzmxjrudgejlvkrnbg.supabase.co",
  supabaseAnonKey: "sb_publishable_om_qle_ylr3laQFgYdLJVg_79o5nTYh", // 공개 키 (publishable)
  // 공고 링크 읽기·고용24 추천 기능(Edge Function) 이름 — Supabase가 자동으로 붙인 이름을 그대로 씀
  jobFetchFunction: "clever-processor",
};
