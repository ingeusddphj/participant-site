const assert = require("node:assert/strict");
const { test } = require("node:test");

global.window = global;
require("../assets/jobparse.js");

const today = new Date(2026, 11, 25);
const links = {
  jobkorea: "https://www.jobkorea.co.kr/Recruit/GI_Read/11111111",
  saramin: "https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=11111111",
  incruit: "https://job.incruit.com/jobdb_info/jobpost.asp?job=11111111",
  linkareer: "https://linkareer.com/activity/111111",
  jasoseol: "https://jasoseol.com/recruit/11111",
  work24: "https://www.work24.go.kr/wk/a/b/1500/empDetailAuthView.do?wantedAuthNo=TEST00000001",
};

test("기존 잡코리아 링크, 복수 링크, 카톡 문구와 직무 내역", () => {
  const line = "예시전자/인사노무/신입/서울 강남구/대졸/0110";
  const [job] = parseJobText([links.jobkorea, line].join("\n"), today);
  assert.equal(job.company, "예시전자");
  assert.equal(job.role, "인사노무");
  assert.equal(job.career, "신입");
  assert.equal(job.deadline, "2027-01-10");
  assert.equal(job.area, "서울");
  assert.equal(jobToKakao(job), [links.jobkorea, line.replace("/서울 강남구/대졸", "/대졸/서울 강남구")].join("\n"));
  assert.deepEqual(parseJobText(links.jobkorea + "\n" + links.saramin).map((j) => j._linkOnly), [true, true]);
  const [intern] = parseJobText("예시기업/사무 보조/인턴 6개월/신입/학력무관/경기 평택/상시", today);
  assert.equal(intern.months, 6);
  assert.equal(intern.recommend, false);
  assert.equal(intern.rolling, true);
});

const textCases = [
  ["saramin", "사람인", ["[가상기업 가] 회계 담당", "경력", "경력 2년 이상", "근무형태: 정규직", "근무지역: 서울 마포구", "접수기간: 2026.12.22 ~ 2027.01.11"],
    { role: "회계 담당", career: "경력 2년↑", employment: "정규직", deadline: "2027-01-11" }],
  ["incruit", "인크루트", ["회사명\t가상기업 나", "공고 제목: 물류 지원", "고용형태\t계약직 6개월", "급여조건: 월급 250만원", "마감일: 20270102"],
    { role: "물류 지원", months: 6, employment: "계약직", salary: "월급 250만원", deadline: "2027-01-02" }],
  ["linkareer", "링커리어", ["기업명: 가상기업 다", "공고명: 데이터 인턴", "채용형태", "신입", "모집직무", "IT/개발", "학력: 학력 무관", "기업형태: 중소기업"],
    { role: "데이터 인턴", career: "신입", education: "학력무관", category: "강소·중소", employment: "인턴" }],
  ["jasoseol", "자소설닷컴", ["회사명: 가상기업 라", "모집 직무: 웹 프론트엔드", "지원 마감: 채용 시 마감", "경력: 신입/경력"],
    { role: "웹 프론트엔드", career: "신입/경력", rolling: true, recommend: false }],
  ["work24", "고용24", ["사업장명: 가상기업 마", "채용제목: 생산 보조", "고용형태: 기간의 정함이 있는 근로계약 3개월", "경력조건: 관계없음", "근무예정지: 경기 안산시", "접수마감일: 2027년 1월 9일"],
    { role: "생산 보조", employment: "계약직", months: 3, career: "경력무관", area: "경기", deadline: "2027-01-09" }],
];

for (const [site, name, lines, fields] of textCases) {
  test(name + " 요약을 기존 편집 필드로 변환", () => {
    const [job] = parseJobText([links[site], ...lines].join("\r\n"), today);
    assert.equal(job.link, site === "work24" ? work24PostingLink(links[site]) : links[site]);
    assert.equal(job._source, name);
    assert.equal(job._linkOnly, undefined);
    assert.match(job.company, /^가상기업 /);
    for (const [key, value] of Object.entries(fields)) assert.equal(job[key], value, key);
    assert.equal(parseJobText(links[site], today)[0]._linkOnly, true);
  });
}

test("서로 다른 공고의 상세 링크와 요약을 분리하고 기업 홈페이지는 제외", () => {
  const batch = [links.jobkorea, "가상 기업 가/기존 직무/신입/서울/대졸/0110", links.linkareer,
    "기업명: 가상 기업 나", "공고명: 인턴", "홈페이지", "https://employer.example.test/",
    links.jasoseol, "기업명: 가상 기업 다", "공고명: 디자인", "지원 마감: 채용 시 마감"];
  const jobs = parseJobText(batch.join("\n"), today);
  assert.deepEqual(jobs.map((j) => j.link), [links.jobkorea, links.linkareer, links.jasoseol]);
  assert.deepEqual(jobs.map((j) => j.role), ["기존 직무", "인턴", "디자인"]);
  const [withoutLink] = parseJobText("기업명: 가상 기업\n공고명: 예시\n홈페이지\nhttps://employer.example.test/", today);
  assert.equal(withoutLink.link, "");
});

test("공고 주소의 웹 스킴 제한과 고용24 공식 상세 주소 정규화", () => {
  for (const link of ["ftp://example.test/post", "file:///test", "//example.test", "https://person@example.test/", "https://exa mple.test/", "https:\\example.test"]) {
    assert.equal(safeJobLink(link), "");
  }
  assert.equal(safeJobLink("http://example.test/post?x=1&y=2"), "http://example.test/post?x=1&y=2");
  assert.equal(jobSource("https://linkareer.com/"), "");
  assert.equal(work24PostingLink("https://www.work24.go.kr/"), "");
  assert.equal(work24PostingLink(links.work24.replace("www.", "m.") + "&unused=synthetic#detail"), work24PostingLink(links.work24));
  assert.equal(new URL(work24PostingLink(links.work24)).searchParams.get("infoTypeGroup"), "tb_workinfoworknet");
});

test("공고 날짜 검증과 미확인 고용형태", () => {
  for (const validThrough of ["2027-02-30", "2027-13-01", "20270230"]) {
    assert.equal(fromPosting({ validThrough }, today).deadline, null);
  }
  assert.equal(fromPosting({ validThrough: "2027.01.09 (채용 시 조기 마감)" }, today).deadline, "2027-01-09");
  assert.equal(fromPosting({ validThrough: "2027.01.09 ~ 채용 시까지" }, today).rolling, true);
  assert.equal(fromPosting({ validThrough: "2027.1.9 ~" }, today).deadline, null);
  assert.equal(fromPosting({ validThrough: "2027.12.28 ~ 1.2 (일) 23:59" }, today).deadline, "2028-01-02");
  assert.equal(parseJobText("예시/직무/0230", today)[0].deadline, null);
  assert.equal(fromJobkorea({ validThrough: "2027-04-31T10:00" }).deadline, null);
  assert.equal(fromJobkorea({ summary: "마감일: 2027.01.03 (채용 시 조기 마감)" }).deadline, "2027-01-03");
  assert.equal(fromJobkorea({ summary: "마감일: 상시" }).rolling, true);
  assert.equal(fromPosting({}, today).recommend, false);
  assert.equal(jobSource("https://work24.go.kr.example.test/post"), "");
  assert.equal(jobSource("https://user@example.test/https://work24.go.kr"), "");
});

let handler;
let key = "synthetic-key-for-unit-test";
const realFetch = global.fetch;
global.Deno = {
  serve(fn) { handler = fn; },
  env: { get(name) { return { SUPABASE_URL: "https://supabase.example.test", WORK24_API_KEY: key }[name]; } },
};
require("../supabase/functions/fetch-job/index.ts");

async function invoke(body, upstream, { denied = false, auth = true, rpcStatus = 200, method = "POST", rawBody } = {}) {
  global.fetch = async (url, options) => {
    if (url === "https://supabase.example.test/rest/v1/rpc/is_admin") {
      assert.equal(options.headers.Authorization, "Bearer dummy-session");
      assert.equal(options.redirect, "error");
      return Response.json(!denied, { status: rpcStatus });
    }
    return upstream(new URL(url), options);
  };
  try {
    const response = await handler(new Request("https://edge.example.test", {
      method,
      body: method === "GET" ? undefined : rawBody ?? JSON.stringify(body),
      headers: auth ? { Authorization: "Bearer dummy-session" } : {},
    }));
    return { status: response.status, data: await response.json() };
  } finally {
    global.fetch = realFetch;
  }
}

const jsonLd = (data) => '<script type="application/ld+json">' + JSON.stringify(data) + "</script>";
const posting = {
  description: '<p>합성 설명</p><img src="https://image.example.test/mock.png">',
  image: "https://image.example.test/logo.png",
  "@type": ["https://schema.org/JobPosting"], title: "가상 직무", hiringOrganization: { name: "가상기업" },
  employmentType: ["CONTRACTOR"], validThrough: "2027-01-12",
  experienceRequirements: { description: "신입" }, educationRequirements: { credentialCategory: "학력무관" },
  jobLocation: { address: { addressRegion: "서울", addressLocality: "마포구" } },
};

for (const [site, html] of Object.entries({
  jobkorea: jsonLd({ ...posting, "@type": "JobPosting", jobLocation: { address: { streetAddress: "서울 강남구 가상로" } } }) +
    '<meta name="description" content="경력: 경력 3년이상, 마감일: 2027.01.12">',
  saramin: '<meta content="[가상기업] 가상 직무 - 사람인" property="og:title">',
  incruit: jsonLd({ "@graph": [{ "@type": "Organization" }, posting] }),
  linkareer: jsonLd([posting]),
  jasoseol: '<meta property="og:title" content="가상기업 채용공고 - 가상 직무 | 자소서 문항">',
})) {
  test(site + " 상세 링크 → Edge 함수 → 양식 변환", async () => {
    const result = await invoke({ url: links[site] }, (url, options) => {
      assert.equal(url.href, links[site]);
      assert.equal(options.redirect, "manual");
      return new Response(html);
    });
    assert.equal(result.status, 200);
    assert.doesNotMatch(JSON.stringify(result.data), /image\.example\.test|합성 설명/);
    const job = site === "jobkorea" ? fromJobkorea(result.data) : fromPosting(result.data);
    assert.equal(job.company, "가상기업");
    assert.equal(job.role, "가상 직무");
    if (site === "jobkorea") {
      assert.equal(job.career, "경력 3년↑");
      assert.equal(job.deadline, "2027-01-12");
      assert.equal(job.region, "서울 강남구");
    }
    if (site === "incruit" || site === "linkareer") {
      assert.equal(job.employment, "계약직");
      assert.equal(job.region, "서울 마포구");
    }
  });
}

test("인증되지 않은 요청과 관리자가 아닌 요청은 공고 조회 전에 거절", async () => {
  const noFetch = () => assert.fail("외부 요청이 발생함");
  for (const auth of [true, false]) {
    assert.equal((await invoke({ action: "work24-suggestions", keyword: "회계" }, noFetch, { auth, denied: true })).status, 401);
  }
});

test("공고 주소 검증과 같은 출처 내 이동", async () => {
  const noFetch = () => assert.fail("지원하지 않는 외부 요청이 발생함");
  for (const url of ["https://work24.go.kr.example.test/post", "https://127.0.0.1/", "https://linkareer.com:4430/activity/1", "https://www.saramin.co.kr/zf_user/jobs/list"]) {
    assert.equal((await invoke({ url }, noFetch)).status, 400);
  }
  const rejected = await invoke({ url: links.saramin }, (url) => {
    assert.equal(url.href, links.saramin);
    return Response.redirect("https://redirect.example.test/secret");
  });
  assert.equal(rejected.status, 422);
  const allowed = await invoke({ url: links.saramin }, (url) =>
    url.pathname.includes("relay/") ? Response.redirect(links.saramin.replace("relay/", "")) : new Response(jsonLd(posting)));
  assert.equal(allowed.status, 200);
});

test("접근 제한 및 누락된 공고에서 복사 입력 안내", async () => {
  for (const [http, status] of [[403, 502], [200, 422]]) {
    const x = await invoke({ url: links.jasoseol }, () => new Response("<html>Unavailable</html>", { status: http }));
    assert.equal(x.status, status);
    assert.match(x.data.error, /요약 항목을 복사/);
  }
});

test("자소설 공유용 ec 주소와 일반 채용달력 분리", async () => {
  const link = "https://jasoseol.com/recruit?ec=11111";
  assert.equal(jobSource(link), "자소설닷컴");
  assert.equal(jobSource("https://jasoseol.com/recruit"), "");
  const result = await invoke({ url: link }, (url) => {
    assert.equal(url.href, link);
    return new Response("<title>채용달력</title>");
  });
  assert.equal(result.status, 422);
  assert.match(result.data.error, /요약 항목을 복사/);
});

test("고용24 상세 API 호출과 공개 요약 필드만 반환", async () => {
  const result = await invoke({ url: links.work24 }, (url, options) => {
    assert.equal(url.origin, "https://www.work24.go.kr");
    assert.match(url.pathname, /210D01\.do$/);
    assert.equal(options.redirect, "error");
    assert.equal(url.searchParams.get("authKey"), key);
    assert.equal(url.searchParams.get("wantedAuthNo"), "TEST00000001");
    assert.equal(url.searchParams.get("infoSvc"), "VALIDATION");
    assert.equal(url.searchParams.get("callTp"), "D");
    assert.equal(url.searchParams.get("returnType"), "XML");
    assert.deepEqual([...url.searchParams.keys()].sort(), ["authKey", "callTp", "infoSvc", "returnType", "wantedAuthNo"]);
    return new Response("<wantedDtl><corpInfo><corpNm><![CDATA[가상 & 기업]]></corpNm></corpInfo>" +
      "<wantedInfo><wantedTitle>회계 &amp; 총무</wantedTitle><receiptCloseDt>채용시까지</receiptCloseDt>" +
      "<empTpNm>기간의 정함이 없는 근로계약</empTpNm><eduNm>학력무관</eduNm><workRegion>서울 마포구</workRegion>" +
      "</wantedInfo><empchargeInfo><contactTelno>PLACEHOLDER</contactTelno></empchargeInfo></wantedDtl>");
  });
  assert.equal(result.status, 200);
  const job = fromPosting(result.data);
  assert.equal(job.company, "가상 & 기업");
  assert.equal(job.role, "회계 & 총무");
  assert.equal(job.rolling, true);
  assert.equal(job.employment, "정규직");
  assert.equal(new URL(result.data.link).searchParams.get("infoTypeGroup"), "tb_workinfoworknet");
  assert.doesNotMatch(JSON.stringify(result.data), /synthetic-key|PLACEHOLDER/);
});

const wanted = (id, date, svc = "VALIDATION") => "<wanted><wantedAuthNo>" + id + "</wantedAuthNo>" +
  "<company>가상기업</company><title>가상 구인</title><salTpNm>월급</salTpNm><sal>250만원</sal><region>서울 마포구</region>" +
  "<closeDt>" + date + "</closeDt><infoSvc>" + svc + "</infoSvc><empTpCd>20</empTpCd>" +
  "<minEdubg>고졸</minEdubg><maxEdubg>고졸</maxEdubg><busino>PLACEHOLDER</busino></wanted>";

test("고용24 추천에서 마감·중복·비공식 항목 제외 및 등록용 변환", async () => {
  const result = await invoke({ action: "work24-suggestions", keyword: "  회계 사무  " }, (url) => {
    assert.match(url.pathname, /210L01\.do$/);
    assert.equal(url.searchParams.get("keyword"), "회계 사무");
    assert.equal(url.searchParams.get("display"), "10");
    assert.equal(url.searchParams.get("startPage"), "1");
    assert.equal(url.searchParams.get("callTp"), "L");
    assert.equal(url.searchParams.get("returnType"), "XML");
    assert.equal(url.searchParams.get("sortOrderBy"), "DESC");
    assert.equal(url.origin, "https://www.work24.go.kr");
    assert.equal(url.searchParams.get("authKey"), key);
    return new Response("<?xml version='1.0'?><wantedRoot><total>6</total>" +
      wanted("TEST00000001", "20991231") + wanted("TEST00000001", "20991231") +
      wanted("TEST00000002", "20000101") + wanted("TEST00000003", "채용시까지") +
      wanted("TEST00000004", "2099-02-30") + wanted("TEST00000005", "20991231", "OTHER") + "</wantedRoot>");
  });
  assert.equal(result.status, 200);
  assert.equal(result.data.suggestions.length, 2);
  assert.equal(fromPosting(result.data.suggestions[0]).deadline, "2099-12-31");
  assert.equal(fromPosting(result.data.suggestions[0]).salary, "월급 250만원");
  assert.equal(fromPosting(result.data.suggestions[1]).rolling, true);
  assert.doesNotMatch(JSON.stringify(result.data), /synthetic-key|PLACEHOLDER/);
});

test("고용24 키 미설정·빈 결과·공식 API 오류와 인증키 오류 유출 방지", async () => {
  const body = { action: "work24-suggestions", keyword: "회계" };
  const saved = key;
  key = undefined;
  try {
    assert.equal((await invoke(body, () => assert.fail("키 없이 요청이 발생함"))).status, 503);
  } finally { key = saved; }
  assert.equal((await invoke({ ...body, keyword: " " }, () => assert.fail("빈 검색어 요청이 발생함"))).status, 400);
  assert.deepEqual((await invoke(body, () => new Response("<wantedRoot><total>0</total></wantedRoot>"))).data.suggestions, []);
  for (const error of ["<error>" + key + "</error>", "invalid XML", "<!DOCTYPE wantedRoot><wantedRoot><total>0</total></wantedRoot>"]) {
    const result = await invoke(body, () => new Response(error));
    assert.equal(result.status, 502);
    assert.equal(JSON.stringify(result.data).includes(key), false);
  }
  const failed = await invoke(body, (url) => { throw new Error("could not fetch " + url.href); });
  assert.equal(failed.status, 502);
  assert.equal(JSON.stringify(failed.data).includes(key), false);
});

test("GET·잘못된 JSON·과대 요청과 권한 확인 실패 처리", async () => {
  const noFetch = () => assert.fail("공고 사이트 요청이 발생함");
  assert.equal((await invoke({}, noFetch, { method: "GET" })).status, 405);
  assert.equal((await invoke({}, noFetch, { rawBody: "{" })).status, 400);
  assert.equal((await invoke({}, noFetch, { rawBody: "x".repeat(16_385) })).status, 413);
  assert.equal((await invoke({}, noFetch, { rpcStatus: 401 })).status, 401);
  assert.equal((await invoke({}, noFetch, { rpcStatus: 500 })).status, 502);
});

test("키 없이 고용24 상세 거절, 기존 잡코리아 읽기는 계속 가능", async () => {
  const saved = key;
  key = undefined;
  try {
    const detail = await invoke({ url: links.work24 }, () => assert.fail("키 없이 공식 API 요청이 발생함"));
    assert.equal(detail.status, 503);
    const legacy = await invoke({ url: links.jobkorea }, () => new Response(jsonLd({ ...posting, "@type": "JobPosting" })));
    assert.equal(legacy.status, 200);
    assert.equal(legacy.data.company, "가상기업");
  } finally { key = saved; }
});

test("고용24 HTTP 오류와 반사된 키를 응답에 포함하지 않음", async () => {
  const body = { action: "work24-suggestions", keyword: "회계" };
  for (const code of [401, 429, 503]) {
    const result = await invoke(body, () => new Response(key, { status: code }));
    assert.equal(result.status, 502);
    assert.equal(JSON.stringify(result.data).includes(key), false);
  }
  const encoded = "&#115;" + key.slice(1);
  const result = await invoke(body, () => new Response("<wantedRoot><total>0</total><message>" + encoded + "</message></wantedRoot>"));
  assert.equal(result.status, 502);
  assert.equal(JSON.stringify(result.data).includes(key), false);
});

test("공고 본문에서 읽은 요약과 주소창의 원문 URL을 별도로 처리", () => {
  const summary = "[가상기업] 운영지원 인턴\n접수기간\n26.12.28 ~ 27.01.03\n근무지역\n서울\n홈페이지\nhttps://example.test/";
  const job = parseJobSummary(summary);
  assert.equal(job.link, "");
  assert.equal(job.company, "가상기업");
  assert.equal(job.employment, "인턴");
  assert.equal(job.deadline, "2027-01-03");
  assert.equal(parseJobSummary(links.linkareer + "\n" + summary).link, links.linkareer);
});

test("고용24 공개 화면의 전형방법 뒤 마감일과 한국 날짜 경계", () => {
  const [job] = parseJobText([links.work24, "사업장명: 가상기업", "채용제목: 운영지원", "접수 기간: 2027.01.01 ~ 2027.01.15",
    "전형방법", "서류 및 면접", "접수 마감일", "2027.01.12 (Tue) 13:00", "채용 담당자 정보", "우대사항: 복사에서 제외"].join("\n"), today);
  assert.equal(job.deadline, "2027-01-12");
  assert.equal(job.etc, "");
  assert.equal(jobToday(Date.parse("2026-12-31T14:59:59Z")), "2026-12-31");
  assert.equal(jobToday(Date.parse("2026-12-31T15:00:00Z")), "2027-01-01");
});

test("정확한 마감일과 종료 표시를 접수 시작일 또는 상시로 잘못 해석하지 않음", () => {
  for (const validThrough of ["2027.01.15 ~ 2027.02.29", "2027.01.15 ~ 날짜 미정", "2027.02.12 ~ 2.1",
    "상시채용 종료", "종료 (채용시까지)", "2027-01-15 / 2027-01-31"]) {
    const job = fromPosting({ validThrough }, today);
    assert.equal(job.deadline, null, validThrough);
    assert.equal(job.rolling, false, validThrough);
  }
  assert.equal(fromPosting({ validThrough: "2027-01-03T23:59:59+09:00" }, today).deadline, "2027-01-03");
  assert.equal(fromPosting({ validThrough: "2027.12.28 ~ 2/29" }, today).deadline, "2028-02-29");
});

test("고용24 추천 시간선택제 코드, 종료 문구와 잘못된 범위", async () => {
  const result = await invoke({ action: "work24-suggestions", keyword: "사무" }, () => new Response("<wantedRoot><total>4</total>" +
    wanted("TEST00000001", "20991231").replace("<empTpCd>20", "<empTpCd>11") +
    wanted("TEST00000002", "20991231").replace("<empTpCd>20", "<empTpCd>21") +
    wanted("TEST00000003", "2099.12.31 ~ 날짜 미정") +
    wanted("TEST00000004", "상시채용 종료") + "</wantedRoot>"));
  assert.equal(result.status, 200);
  assert.deepEqual(result.data.suggestions.map((row) => fromPosting(row).employment), ["아르바이트", "계약직"]);
});
