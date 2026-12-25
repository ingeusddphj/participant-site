// 관리자 채용정보의 링크 읽기와 고용24 추천에 사용하는 Supabase Edge Function.
// 기존 설치 이름 및 인증 설정은 assets/config.js와 docs/job-import.md 참고.

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });

const decode = (s: string) =>
  s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));

// 페이지 안의 검색엔진용 정보(JobPosting)와 요약 문구(meta description)를 꺼냄
function extract(html: string) {
  let posting: Record<string, unknown> | null = null;
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)) {
    try {
      const data = JSON.parse(m[1].trim());
      const list = Array.isArray(data) ? data : data["@graph"] || [data];
      const found = list.find((x: Record<string, unknown>) => x && x["@type"] === "JobPosting");
      if (found) { posting = found; break; }
    } catch (_) { /* 다음 블록 */ }
  }
  const meta = (name: string) => {
    const re = new RegExp(`<meta[^>]*(?:name|property)=["']${name}["'][^>]*content=["']([^"']*)["']`, "i");
    const m = html.match(re);
    return m ? decode(m[1]) : "";
  };
  // 근무지가 여러 곳이면 페이지 안 locationAttributes 목록에 모두 들어 있음
  const la = html.match(/\\?"locationAttributes\\?":\[(.*?)\]/);
  const addresses = la ? [...la[1].matchAll(/\\?"address\\?":\\?"(.*?)\\?"/g)].map((m) => decode(m[1]).trim()).filter(Boolean) : [];
  const p = (posting || {}) as Record<string, any>;
  const loc = Array.isArray(p.jobLocation) ? p.jobLocation[0] : p.jobLocation;
  return {
    company: p.hiringOrganization?.name || "",
    title: p.title || "",
    employmentType: p.employmentType || "",
    validThrough: p.validThrough || "",
    experience: p.experienceRequirements || "",
    education: typeof p.educationRequirements === "string" ? p.educationRequirements : p.educationRequirements?.credentialCategory || "",
    address: loc?.address?.streetAddress || loc?.address?.addressLocality || "",
    addresses,
    summary: meta("description") || meta("og:description"),
    ogTitle: meta("og:title"),
  };
}

// 부른 사람이 관리자인지 확인 (DB의 is_admin 함수에 그 사람의 로그인 정보로 물어봄)
async function isAdmin(req: Request) {
  const auth = req.headers.get("Authorization") || "";
  const apikey = req.headers.get("apikey") || Deno.env.get("SUPABASE_ANON_KEY") || "";
  if (!/^Bearer \S+$/i.test(auth)) return false;
  const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/rpc/is_admin`, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
    headers: { apikey, Authorization: auth, "Content-Type": "application/json" },
    body: "{}",
  });
  if (r.status === 401 || r.status === 403) return false;
  if (!r.ok) throw new UserError("관리자 권한을 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요.", 502);
  return (await r.json()) === true;
}


type Source = "jobkorea" | "saramin" | "incruit" | "linkareer" | "jasoseol" | "work24";

function sourceOf(u: URL): Source | undefined {
  if (u.protocol !== "https:" || u.port || u.username || u.password) return;
  const h = u.hostname;
  const p = u.pathname;
  if (/(^|\.)jobkorea\.co\.kr$/.test(h)) return "jobkorea";
  if (/^(?:(?:www|m)\.)?saramin\.co\.kr$/.test(h) &&
      /^\/zf_user\/jobs\/(?:relay\/)?view\/?$/.test(p) && /^\d+$/.test(u.searchParams.get("rec_idx") || "")) return "saramin";
  if (/^(?:(?:www|m|job)\.)?incruit\.com$/.test(h) &&
      /^\/jobdb_info\/jobpost\.asp$/i.test(p) && /^\d+$/.test(u.searchParams.get("job") || "")) return "incruit";
  if (/^(?:www\.)?linkareer\.com$/.test(h) && /^\/activity\/\d+\/?$/.test(p)) return "linkareer";
  if (/^(?:www\.)?jasoseol\.com$/.test(h) &&
      (/^\/recruit\/\d+\/?$/.test(p) || (/^\/recruit\/?$/.test(p) && /^\d+$/.test(u.searchParams.get("ec") || "")))) return "jasoseol";
  if (/^(?:(?:www|m)\.)?work24\.go\.kr$/.test(h) &&
      p === "/wk/a/b/1500/empDetailAuthView.do" && /^[A-Za-z0-9]{8,30}$/.test(u.searchParams.get("wantedAuthNo") || "") &&
      [null, "VALIDATION"].includes(u.searchParams.get("infoTypeCd"))) return "work24";
}

const MAX_HTML_BYTES = 6_000_000;
const MAX_XML_BYTES = 1_000_000;
const MAX_REQUEST_BYTES = 16_384;
const work24Base = "https://www.work24.go.kr/cm/openApi/call/wk/";
const fallback = "공고 페이지의 요약 항목을 복사해 붙여넣거나 직접 입력해 주세요.";

class UserError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

// 응답을 제한하고 리디렉션은 호출자가 명시적으로 확인한다.
async function readBody(response: Request | Response, maxBytes: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const charset = response.headers.get("content-type")?.match(/charset=["']?([\w-]+)/i)?.[1];
  let decoder: TextDecoder;
  try { decoder = new TextDecoder(charset || "utf-8"); } catch (_) { decoder = new TextDecoder(); }
  let text = "", bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new UserError("처리할 수 있는 크기를 초과했어요.", 413);
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function readPostingPage(url: URL, source: Source) {
  const signal = AbortSignal.timeout(9000);
  for (let hops = 0; hops <= 3; hops++) {
    const response = await fetch(url.href, {
      redirect: "manual", signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
        "Accept-Language": "ko-KR,ko;q=0.9",
      },
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel().catch(() => {});
      const target = response.headers.get("location");
      if (!target) break;
      url = new URL(target, url);
      if (sourceOf(url) !== source) break;
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new UserError("공고 페이지를 열지 못했어요. " + fallback, 502);
    }
    return readBody(response, MAX_HTML_BYTES);
  }
  throw new UserError("공고 상세 주소로 이동할 수 없어요. " + fallback, 422);
}

const entity = (s: string) => s.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (whole, value: string) => {
  if (value.startsWith("#")) {
    const code = value[1].toLowerCase() === "x" ? parseInt(value.slice(2), 16) : Number(value.slice(1));
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : whole;
  }
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return named[value.toLowerCase()];
});

function textValue(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 300) : "";
}

function extractPosting(html: string, source: Source) {
  for (const m of html.matchAll(/<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    try {
      const parsed = JSON.parse(m[1]);
      const entries = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.["@graph"]) ? parsed["@graph"] : [parsed];
      for (const p of entries) {
        if (![].concat(p?.["@type"] || []).some((type) => /^(?:https?:\/\/schema\.org\/)?JobPosting$/.test(type))) continue;
        const company = textValue(p.hiringOrganization?.name);
        const title = textValue(p.title || p.name);
        if (!company || !title) continue;
        const location = (Array.isArray(p.jobLocation) ? p.jobLocation[0] : p.jobLocation)?.address;
        const address = typeof location === "string" ? location :
          [location?.addressRegion, location?.addressLocality].filter(Boolean).join(" ") || location?.streetAddress;
        return {
          company, title, address: textValue(address),
          employmentType: (Array.isArray(p.employmentType) ? p.employmentType : [p.employmentType]).map(textValue).filter(Boolean),
          experience: textValue(p.experienceRequirements?.description || p.experienceRequirements),
          education: textValue(p.educationRequirements?.credentialCategory || p.educationRequirements),
          validThrough: textValue(p.validThrough),
        };
      }
    } catch (_) { /* 다음 JSON-LD 블록 확인 */ }
  }
  // 회사명과 제목을 함께 보여 주는 공고 제목 형식만 사용한다.
  const metas = new Map<string, string>();
  for (const tag of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = new Map([...tag[0].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)]
      .map(([, key, double, single]) => [key.toLowerCase(), entity(double ?? single)]));
    const name = attrs.get("property") || attrs.get("name");
    if (name) metas.set(name, attrs.get("content") || "");
  }
  const og = metas.get("og:title") || "";
  const match = source === "saramin" ? og.match(/^\[([^\]]+)\]\s*(.+?)\s*[-|]\s*사람인(?:\s|$)/) :
    source === "linkareer" ? og.match(/^\[([^\]]+)\]\s*(.+?)\s*\|.*링커리어/) :
    source === "jasoseol" ? og.match(/^(.+?)\s*채용공고\s*-\s*(.+?)(?:\s*\||$)/) : null;
  return match ? { company: textValue(match[1]), title: textValue(match[2]) } : null;
}

function xmlTag(xml: string, name: string) {
  const value = xml.match(new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">"))?.[1]?.trim() || "";
  const cdata = value.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  return textValue(cdata ? cdata[1] : entity(value));
}

function work24Link(id: string) {
  const query = new URLSearchParams({ wantedAuthNo: id, infoTypeCd: "VALIDATION", infoTypeGroup: "tb_workinfoworknet" });
  return "https://www.work24.go.kr/wk/a/b/1500/empDetailAuthView.do?" + query;
}

async function work24Xml(endpoint: string, params: Record<string, string>, root: string) {
  const key = Deno.env.get("WORK24_API_KEY")?.trim();
  if (!key) throw new UserError("고용24 연동을 사용하려면 관리자 서버에 인증키를 설정해 주세요.", 503);
  const url = new URL(endpoint, work24Base);
  url.search = new URLSearchParams({ authKey: key, returnType: "XML", ...params }).toString();
  try {
    const res = await fetch(url.href, { redirect: "error", signal: AbortSignal.timeout(8000) });
    if (!res.ok) { await res.body?.cancel(); throw new Error("HTTP"); }
    const xml = await readBody(res, MAX_XML_BYTES);
    // 고정된 명세의 XML만 받아 명시한 필드만 추출한다. DTD 및 키가 반사된 응답은 거절한다.
    if (/<!DOCTYPE|<!ENTITY/i.test(xml) || xml.includes(key) || entity(xml).includes(key) ||
        !new RegExp("^(?:\\s*<\\?xml[^?]*\\?>)?\\s*<" + root + "(?:\\s[^>]*)?>[\\s\\S]*</" + root + ">\\s*$").test(xml)) {
      throw new Error("Unexpected XML");
    }
    return xml;
  } catch (_) {
    // 인증키가 들어 있는 요청 URL 및 고용24 원문 오류는 응답이나 로그에 남기지 않는다.
    throw new UserError("고용24 API에 연결하지 못했어요. 인증 상태와 사용 한도를 확인해 주세요.", 502);
  }
}

async function work24Detail(id: string) {
  const xml = await work24Xml("callOpenApiSvcInfo210D01.do",
    { callTp: "D", wantedAuthNo: id, infoSvc: "VALIDATION" }, "wantedDtl");
  const corp = xml.match(/<corpInfo>([\s\S]*?)<\/corpInfo>/)?.[1] || "";
  const job = xml.match(/<wantedInfo>([\s\S]*?)<\/wantedInfo>/)?.[1] || "";
  const company = xmlTag(corp, "corpNm"), title = xmlTag(job, "wantedTitle");
  if (!company || !title) throw new UserError("고용24 상세 정보를 찾지 못했어요. " + fallback, 422);
  return {
    company, title, link: work24Link(id), address: xmlTag(job, "workRegion"), employmentType: xmlTag(job, "empTpNm"),
    experience: xmlTag(job, "enterTpNm"), education: xmlTag(job, "eduNm"), validThrough: xmlTag(job, "receiptCloseDt"),
    salary: xmlTag(job, "salTpNm"),
  };
}

async function work24Suggestions(keyword: unknown) {
  if (typeof keyword !== "string" || !keyword.trim() || keyword.trim().length > 60) {
    throw new UserError("추천 검색어를 1~60자로 입력해 주세요.", 400);
  }
  const xml = await work24Xml("callOpenApiSvcInfo210L01.do",
    { callTp: "L", startPage: "1", display: "10", keyword: keyword.trim(), sortOrderBy: "DESC" }, "wantedRoot");
  const rows = [...xml.matchAll(/<wanted>([\s\S]*?)<\/wanted>/g)];
  const total = xmlTag(xml, "total");
  if (!/^\d+$/.test(total) || (total === "0") !== (rows.length === 0) || rows.length > Number(total)) {
    throw new UserError("고용24에서 채용 목록을 받지 못했어요.", 502);
  }
  const today = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const seen = new Set<string>();
  const suggestions = [];
  for (const [, row] of rows.slice(0, 10)) {
    const field = (name: string) => xmlTag(row, name);
    const id = field("wantedAuthNo"), company = field("company"), title = field("title");
    if (!/^[A-Za-z0-9]{8,30}$/.test(id) || field("infoSvc") !== "VALIDATION" || !company || !title || seen.has(id)) continue;
    const close = field("closeDt");
    const day = close.replace(/(?:\s*\((?:[월화수목금토일](?:요일)?|Mon|Tue|Wed|Thu|Fri|Sat|Sun)\))?(?:[T\s]+\d{1,2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?)?\s*(?:까지)?$/i, "").trim();
    const date = day.match(/^(\d{4})[.\-/년]\s*(\d{1,2})[.\-/월]\s*(\d{1,2})(?:일|\.)?$/)
      || day.match(/^(\d{4})(\d{2})(\d{2})$/);
    const validThrough = date ? [date[1], date[2].padStart(2, "0"), date[3].padStart(2, "0")].join("-") : close;
    if (date) {
      const parsed = new Date(validThrough + "T00:00:00Z");
      if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== validThrough || validThrough < today) continue;
    } else if (!/^(?:상시(?:\s*(?:채용|모집|접수))?|수시(?:\s*(?:채용|모집))?|(?:채용|충원)\s*시\s*(?:까지|마감)?)$/.test(close)) continue;
    seen.add(id);
    const code = field("empTpCd");
    const employmentType = code === "10" ? "정규직" : code === "11" ? "시간(선택)제" :
      code === "20" ? "계약직" : code === "21" ? "계약직 (시간(선택)제)" : "";
    const education = [...new Set([field("minEdubg"), field("maxEdubg")].filter(Boolean))].join(" ~ ");
    const salary = [field("salTpNm"), field("sal")].filter(Boolean).join(" ");
    suggestions.push({ link: work24Link(id), company, title, employmentType, education, salary,
      address: field("region"), experience: field("career"), validThrough });
  }
  return suggestions;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST 요청만 지원해요." }, 405);
  try {
    if (!(await isAdmin(req))) return json({ error: "관리자로 로그인한 상태에서만 쓸 수 있어요." }, 401);
    let payload;
    try { payload = JSON.parse(await readBody(req, MAX_REQUEST_BYTES)); }
    catch (err) {
      if (err instanceof UserError) throw err;
      return json({ error: "요청 형식을 확인해 주세요." }, 400);
    }
    if (payload?.action === "work24-suggestions") return json({ suggestions: await work24Suggestions(payload.keyword) });
    if (payload?.action !== undefined && payload.action !== "read") return json({ error: "지원하지 않는 요청이에요." }, 400);
    let url: URL;
    const link = typeof payload?.url === "string" ? payload.url.trim() : "";
    if (!/^https?:\/\/[^\s\\]+$/i.test(link)) return json({ error: "공고 링크를 확인해 주세요." }, 400);
    try { url = new URL(link); } catch (_) { return json({ error: "공고 링크를 확인해 주세요." }, 400); }
    if (url.protocol === "http:" && !url.port) url.protocol = "https:";
    url.hash = "";
    const source = sourceOf(url);
    if (!source) return json({ error: "지원하는 사이트의 공고 상세 링크를 넣어 주세요. " + fallback }, 400);
    if (source === "work24") return json({ ok: true, source, ...await work24Detail(url.searchParams.get("wantedAuthNo")!) });
    const html = await readPostingPage(url, source);
    const info = source === "jobkorea" ? extract(html) : extractPosting(html, source);
    if (!info || (!info.company && !info.title)) return json({ error: "공고 정보를 찾지 못했어요. " + fallback }, 422);
    return json({ ok: true, source, ...info });
  } catch (err) {
    if (err instanceof UserError) return json({ error: err.message }, err.status);
    return json({ error: "공고 정보를 읽는 중 문제가 생겼어요. " + fallback }, 502);
  }
});
