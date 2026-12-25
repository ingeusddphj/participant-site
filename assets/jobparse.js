// 카톡으로 보내던 공고 문구를 칸별로 나눠 읽는 함수
// 예)  https://...
//      삼성전자/인사노무/신입/서울/대졸/1210
// 칸의 순서가 아니라 "생김새"로 알아봅니다. 맨 앞 두 칸만 기업명·직무로 봅니다.
// 기업 범주는 이름에 대기업 그룹명이나 '공사·공단' 등이 확실히 있을 때만 채우고, 나머지는 비워 둡니다.
(function () {
  const SEOUL = "종로 중구 용산 성동 광진 동대문 중랑 성북 강북 도봉 노원 은평 서대문 마포 양천 강서 구로 금천 영등포 동작 관악 서초 강남 송파 강동".split(" ");
  const GYEONGGI = "수원 성남 분당 판교 의정부 안양 부천 광명 평택 동두천 안산 고양 일산 과천 구리 남양주 오산 시흥 군포 의왕 하남 용인 기흥 수지 파주 이천 안성 김포 화성 동탄 광주 양주 포천 여주 연천 가평 양평".split(" ");
  const PROVINCES = "인천 부산 대구 대전 울산 세종 강원 충북 충남 전북 전남 경북 경남 제주 충청 전라 경상 창원 청주 천안 아산 구미 포항 거제 전국 재택".split(" ");
  const BIG = "삼성 현대 기아 SK 에스케이 LG 엘지 씨제이 지에스 에이치디 롯데 한화 CJ GS 포스코 POSCO 신세계 이마트 두산 HD 한진 대한항공 KT 카카오 네이버 NAVER 쿠팡 효성 LS 코오롱 아모레 농심 대상 하이닉스".split(" ");
  const PUBLIC = /(공사|공단|진흥원|재단|연구원|공기업|기관|청$|시청|구청|도청|센터$|협회|공제회|은행$)/;

  const has = (list, t) => list.some((w) => t.includes(w));

  function regionArea(t) {
    if (/서울/.test(t) || has(SEOUL, t)) return "서울";
    if (/경기/.test(t) || has(GYEONGGI, t)) return "경기";
    return "기타";
  }
  function guessCategory(company) {
    if (PUBLIC.test(company)) return "공공기관";
    if (has(BIG, company)) return "대기업";
    return "";
  }
  function toDeadline(tok, today) {
    const t = tok.replace(/^~/, "").trim();
    if (/^(상시|수시|채용\s*시|채용시|충원\s*시|마감\s*시)/.test(t)) return { rolling: true };
    let m = t.match(/^(\d{2})(\d{2})$/) || t.match(/^(\d{1,2})[.\-월]\s*(\d{1,2})일?$/);
    if (!m) return null;
    const mo = +m[1], d = +m[2];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    let y = today.getFullYear();
    const cand = new Date(y, mo - 1, d);
    if (cand < new Date(today.getFullYear(), today.getMonth(), today.getDate() - 60)) y += 1; // 한참 지난 날짜면 내년
    const date = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    return validJobDate(date) ? { date } : null;
  }

  function parseLine(line, link, today) {
    const toks = line.split("/").map((s) => s.trim()).filter(Boolean);
    if (toks.length < 2) return null;
    const job = {
      link: link || "", company: toks[0], role: toks[1], category: guessCategory(toks[0]),
      employment: "", months: null, career: "", education: "", region: "", area: "",
      etc: [], deadline: null, rolling: false, salary: "", recommend: null,
    };
    for (const tok of toks.slice(2)) {
      const t = tok.replace(/\s+/g, " ");
      const dl = toDeadline(t, today);
      if (dl && !job.deadline && !job.rolling) { if (dl.rolling) job.rolling = true; else job.deadline = dl.date; continue; }
      const mon = t.match(/(\d+)\s*(개월|달|m\b)/i);
      if (/(정규|계약|인턴|파견|위촉|아르바이트|알바|체험형|전환형)/.test(t) || (/^\d+\s*(개월|달)$/.test(t))) {
        if (/정규/.test(t) && !/전환/.test(t)) job.employment = "정규직";
        else if (/인턴|체험형|전환형/.test(t)) job.employment = "인턴";
        else if (/계약|파견|위촉/.test(t)) job.employment = "계약직";
        else if (/아르바이트|알바/.test(t)) job.employment = "아르바이트";
        if (mon) job.months = +mon[1];
        if (/전환/.test(t)) job.etc.push("정규직 전환형");
        continue;
      }
      if (/(고졸|초대졸|전문대|대졸|학사|석사|박사|학력\s*무관)/.test(t)) {
        job.education = t.replace("학사", "대졸").replace(/학력\s*무관/, "학력무관");
        continue;
      }
      if (/(신입|경력|^무관$|경력\s*무관)/.test(t) && !job.career) {
        job.career = /^무관$/.test(t) ? "경력무관" : t.replace(/\s+/g, " ");
        continue;
      }
      if (/^무관$/.test(t) && job.career && !job.education) { job.education = "학력무관"; continue; }
      if (!job.region && (/(서울|경기)/.test(t) || has(SEOUL, t) || has(GYEONGGI, t) || has(PROVINCES, t) || /^[가-힣]{1,4}(시|군)$/.test(t))) {
        job.region = t; job.area = regionArea(t);
        continue;
      }
      if (/(연봉|월급|급여|시급|만원|협의)/.test(t)) { job.salary = t; continue; }
      job.etc.push(t);
    }
    if (!job.employment) job.employment = "정규직";
    job.recommend = job.employment === "정규직";
    job.etc = job.etc.join(", ");
    return job;
  }

  const linkOnly = (link) => ({
    link, company: "", role: "", category: "", employment: "정규직", months: null, career: "", education: "",
    region: "", area: "", etc: "", deadline: null, rolling: false, salary: "", recommend: true, _linkOnly: true,
  });

  function safeJobLink(link) {
    if (typeof link !== "string" || !/^https?:\/\/[^\s\\]+$/i.test(link.trim())) return "";
    try {
      const url = new URL(link.trim());
      return url.hostname && !url.username && !url.password ? url.href : "";
    } catch (_) { return ""; }
  }

  function work24PostingLink(link) {
    const safe = safeJobLink(link);
    if (!safe) return "";
    const u = new URL(safe);
    const id = u.searchParams.get("wantedAuthNo");
    if (!/^(?:(?:www|m)\.)?work24\.go\.kr$/.test(u.hostname) || u.port ||
        u.pathname !== "/wk/a/b/1500/empDetailAuthView.do" ||
        !id || !/^[A-Za-z0-9]{8,30}$/.test(id) ||
        ![null, "VALIDATION"].includes(u.searchParams.get("infoTypeCd"))) return "";
    const params = new URLSearchParams({ wantedAuthNo: id, infoTypeCd: "VALIDATION", infoTypeGroup: "tb_workinfoworknet" });
    return "https://www.work24.go.kr/wk/a/b/1500/empDetailAuthView.do?" + params;
  }

  function jobSource(link) {
    const safe = safeJobLink(link);
    if (!safe) return "";
    const u = new URL(safe);
    if (u.port) return "";
    const h = u.hostname, p = u.pathname;
    if (/(^|\.)jobkorea\.co\.kr$/.test(h)) return "잡코리아";
    if (/^(?:(?:www|m)\.)?saramin\.co\.kr$/.test(h) &&
        /^\/zf_user\/jobs\/(?:relay\/)?view\/?$/.test(p) && /^\d+$/.test(u.searchParams.get("rec_idx") || "")) return "사람인";
    if (/^(?:(?:www|m|job)\.)?incruit\.com$/.test(h) &&
        /^\/jobdb_info\/jobpost\.asp$/i.test(p) && /^\d+$/.test(u.searchParams.get("job") || "")) return "인크루트";
    if (/^(?:www\.)?linkareer\.com$/.test(h) && /^\/activity\/\d+\/?$/.test(p)) return "링커리어";
    if (/^(?:www\.)?jasoseol\.com$/.test(h) &&
        (/^\/recruit\/\d+\/?$/.test(p) || (/^\/recruit\/?$/.test(p) && /^\d+$/.test(u.searchParams.get("ec") || "")))) return "자소설닷컴";
    if (work24PostingLink(safe)) return "고용24";
    return "";
  }

  function validJobDate(iso) {
    if (typeof iso !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(iso) || iso.startsWith("0000")) return false;
    const date = new Date(iso + "T00:00:00Z");
    return Number.isFinite(+date) && date.toISOString().slice(0, 10) === iso;
  }

  function jobToday(now = Date.now()) {
    return new Date(Number(now) + 9 * 3600000).toISOString().slice(0, 10);
  }

  function koreanCalendarDate() {
    const [year, month, day] = jobToday().split("-").map(Number);
    return new Date(year, month - 1, day);
  }

  function postingDeadline(value, today) {
    const text = String(value || "").trim().replace(/\s*\(\s*(?:채용|충원)\s*시\s*조기\s*마감\s*\)\s*$/, "");
    const endOfDay = /(?:\s*\((?:[월화수목금토일](?:요일)?|Mon|Tue|Wed|Thu|Fri|Sat|Sun)\))?(?:(?:T|\s+)\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?\s*(?:까지)?$/i;
    const split = text.replace(/^[~～∼]\s*/, "").split(/\s*[~～∼]\s*|\s+[-–—]\s+/);
    const end = split.at(-1).replace(endOfDay, "").trim().replace(/\.$/, "");
    if (/^(?:상시(?:\s*(?:채용|모집|접수))?|수시(?:\s*(?:채용|모집))?|(?:채용|충원)\s*시\s*(?:마감)?)$/.test(end)) {
      return { deadline: null, rolling: true };
    }
    const full = (part) => {
      const match = part.match(/^(\d{4}|\d{2})[.\-/년]\s*(\d{1,2})[.\-/월]\s*(\d{1,2})일?$/) ||
        part.match(/^(\d{4})(\d{2})(\d{2})$/);
      if (!match) return "";
      const [, year, month, day] = match;
      return [year.length === 2 ? "20" + year : year, month.padStart(2, "0"), day.padStart(2, "0")].join("-");
    };
    let closed = full(end);
    if (!closed) {
      const startText = split.length === 2 ? split[0].replace(endOfDay, "").trim().replace(/\.$/, "") : "";
      const start = full(startText) || toDeadline(startText, today)?.date;
      const short = end.match(/^(\d{1,2})[.\-/월]\s*(\d{1,2})일?$/) || end.match(/^(\d{2})(\d{2})$/);
      if (short) {
        const month = short[1].padStart(2, "0");
        if (validJobDate(start)) {
          const year = Number(start.slice(0, 4)) + Number(month < start.slice(5, 7));
          closed = [year, month, short[2].padStart(2, "0")].join("-");
          if (closed < start) closed = "";
        } else if (split.length === 1) {
          closed = toDeadline(month + short[2].padStart(2, "0"), today)?.date;
        }
      }
    }
    return { deadline: validJobDate(closed) ? closed : null, rolling: false };
  }

  function fromPosting(r, today = koreanCalendarDate()) {
    const clean = (value) => String(value || "").replace(/\s+/g, " ").trim();
    const company = clean(r.company);
    const role = clean(r.title);
    const types = [].concat(r.employmentType || []).map(clean).join(" / ");
    let employment = "기타";
    if (/INTERN|인턴|체험형/.test(types) || (!types && /인턴/.test(role))) employment = "인턴";
    else if (/CONTRACTOR|TEMPORARY|계약직|기간의 정함이\s*있는|기간제|파견/.test(types)) employment = "계약직";
    else if (/PART_TIME|아르바이트|알바|시간제|시간\(선택\)제/.test(types)) employment = "아르바이트";
    else if (/FULL_TIME|정규직|기간의 정함이\s*없는/.test(types)) employment = "정규직";
    const months = ["계약직", "인턴"].includes(employment) ? Number(types.match(/(\d+)\s*개월/)?.[1]) || null : null;
    const region = clean(r.address);
    let career = clean(r.experience).replace(/\s*이상/, "↑");
    if (/^(무관|관계없음|경력\s*무관)$/.test(career)) career = "경력무관";
    else if (/^\d+\s*(년|개월)/.test(career)) career = "경력 " + career;
    let education = clean(r.education).replace(/\s*이상/, "↑");
    if (/^(무관|관계없음|학력\s*무관)$/.test(education)) education = "학력무관";
    const categories = { 대기업: "대기업", 중견기업: "중견기업", 중소기업: "강소·중소", 강소기업: "강소·중소", 외국계: "외국계", 공공기관: "공공기관", 스타트업: "스타트업" };
    return {
      company, role, category: Object.hasOwn(categories, r.category) ? categories[r.category] : guessCategory(company),
      employment, months, career, education, region, area: regionArea(region),
      etc: clean(r.requirements), salary: clean(r.salary), recommend: employment === "정규직",
      ...postingDeadline(r.validThrough, today),
    };
  }

  // 공고의 요약 영역을 복사할 때 보이는 항목명. 항목 없는 상세 설명은 가져오지 않음.
  const postingLabels = {
    company: "기업명|회사명|업체명|기업|사업장명",
    title: "공고명|공고 제목|채용제목|제목|모집직무|모집 직무|모집직종|모집 직종|모집부문|모집 부문|직무",
    category: "기업형태|기업 범주|기업구분",
    employmentType: "고용형태|근무형태|고용 형태",
    experience: "경력조건|경력 조건|지원자격 경력|경력",
    education: "학력조건|학력 조건|최종학력|학력",
    address: "근무예정지|근무지역|근무 지역|근무지|지역",
    validThrough: "접수 마감일|접수마감일|지원 마감일|지원 마감|지원마감일|마감일|접수마감|접수기간|지원기간|접수 기간|지원 기간",
    requirements: "기타 자격요건|자격면허|우대사항",
    salary: "급여조건|임금조건|급여|연봉",
    hiringType: "채용형태|채용 형태",
  };
  const fieldByLabel = new Map(Object.entries(postingLabels).flatMap(([field, labels]) =>
    labels.split("|").map((label) => [label, field])));
  const labelLine = new RegExp("^(" + [...fieldByLabel.keys()].join("|") + ")(?:\\s*[:：]\\s*|[\\t ]+|$)(.*)$");

  function parsePostingText(lines, today) {
    const posting = {};
    let link = "", pending = "", labeled = 0, bracketed = false, details = false;
    const accept = (field, value) => {
      if (field === "validThrough" && !/기간/.test(value.label)) {
        const date = postingDeadline(value.text, today);
        if (date.deadline || date.rolling) { posting.validThrough = value.text; return; }
      }
      posting[field] ||= value.text;
    };
    for (const line of lines) {
      if (/^https?:\/\/\S+$/.test(line)) {
        if (!link && jobSource(line)) link = work24PostingLink(line) || safeJobLink(line);
        continue;
      }
      if (/^(?:#{1,3}\s*)?(채용\s*담당자(?:\s*정보)?|담당자\s*정보)(?:\s*[:：].*)?$/.test(line)) break;
      if (/^(?:#{1,3}\s*)?(상세내용|상세 요강|상세요강|전형방법|제출서류)(?:\s*[:：].*)?$/.test(line)) {
        details = true; pending = ""; continue;
      }
      const m = line.match(labelLine);
      if (m) {
        pending = m[1];
        const field = fieldByLabel.get(pending);
        if (details && field !== "validThrough") { pending = ""; continue; }
        labeled++;
        if (m[2]) { accept(field, { label: pending, text: m[2] }); pending = ""; }
        continue;
      }
      if (pending) {
        accept(fieldByLabel.get(pending), { label: pending, text: line });
        pending = "";
        continue;
      }
      if (details) continue;
      const heading = line.match(/^\[([^\]]+)\]\s*(.+)$/);
      if (heading && !posting.company && !posting.title) {
        [, posting.company, posting.title] = heading;
        bracketed = true;
      }
    }
    if ((!labeled && !(bracketed && link)) || !posting.company || !posting.title) return null;
    if (posting.hiringType) {
      if (/신입|경력/.test(posting.hiringType)) posting.experience ||= posting.hiringType;
      else posting.employmentType ||= posting.hiringType;
    }
    return { ...fromPosting(posting, today), link, _source: jobSource(link) };
  }

  window.safeJobLink = safeJobLink;
  window.work24PostingLink = work24PostingLink;
  window.validJobDate = validJobDate;
  window.jobToday = jobToday;
  window.parseJobSummary = (text) => parsePostingText(String(text || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean), koreanCalendarDate());
  window.jobSource = jobSource;
  window.fromPosting = fromPosting;

  window.parseJobText = function (text, today = koreanCalendarDate()) {
    const lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const blocks = [[]];
    let hasLink = false;
    for (const line of lines) {
      if (jobSource(line)) {
        if (hasLink) blocks.push([]);
        hasLink = true;
      }
      blocks.at(-1).push(line);
    }
    const copied = blocks.map((block) => parsePostingText(block, today));
    if (copied.some(Boolean)) return blocks.flatMap((block, index) => copied[index] || parseKakaoLines(block, today));
    return parseKakaoLines(lines, today);
  };

  function parseKakaoLines(lines, today) {
    const out = [];
    let link = "";
    for (const line of lines) {
      const url = line.match(/https?:\/\/\S+/);
      const rest = url ? line.replace(url[0], "").trim() : line;
      if (url && !rest.includes("/") && safeJobLink(url[0])) {
        // 링크만 있는 줄: 바로 다음 공고의 링크. 링크가 연달아 오면 앞 링크는 '링크만 있는 공고'로
        if (link) out.push(linkOnly(link));
        link = work24PostingLink(url[0]) || safeJobLink(url[0]);
        continue;
      }
      const job = parseLine(rest, url ? work24PostingLink(url[0]) || safeJobLink(url[0]) : link, today);
      if (job) { out.push(job); link = ""; }
    }
    if (link) out.push(linkOnly(link));
    return out;
  }

  // 다시 카톡 문구로: 기업명/직무/경력/(기간)/학력/지역/기타/마감
  window.jobToKakao = function (j) {
    const emp = j.employment && j.employment !== "정규직" ? `${j.employment}${j.months ? " " + j.months + "개월" : ""}` : "";
    const dl = j.rolling ? "상시" : j.deadline ? j.deadline.slice(5).replace("-", "") : "";
    const parts = [j.company, j.role, j.career, emp, j.education, j.region, j.etc, dl].filter(Boolean);
    const link = work24PostingLink(j.link) || safeJobLink(j.link);
    return (link ? link + "\n" : "") + parts.join("/");
  };
  window.regionArea = regionArea;

  // 잡코리아 공고에서 읽어 온 정보(supabase/functions/fetch-job) → 공고 칸
  window.fromJobkorea = function (r) {
    // (주)·㈜는 공고에 적힌 그대로 둠. '주식회사'·'유한회사' 같은 긴 표기만 뺌
    const company = String(r.company || "").replace(/주식회사|유한회사|재단법인|사단법인/g, "").replace(/\s+/g, " ").trim();
    let title = String(r.title || "").replace(/^(\s*[\[【(][^\]】)]*[\]】)]\s*)+/, "").trim();
    title = title.replace(/^20\d\d년?\s*(상반기|하반기|상·하반기)?\s*/, "");
    if (company && title.startsWith(company)) title = title.slice(company.length).trim();
    title = title.replace(/\s+(신규\s*)?(채용|모집)(\s*공고)?\s*$/, "").trim() || String(r.title || "").trim();
    const types = [].concat(r.employmentType || []).map(String);
    let employment = "정규직";
    if (/인턴/.test(title) || types.includes("INTERN")) employment = "인턴";
    else if (types.includes("FULL_TIME")) employment = "정규직";
    else if (types.some((t) => /CONTRACTOR|TEMPORARY/.test(t))) employment = "계약직";
    else if (types.includes("PART_TIME")) employment = "아르바이트";
    const mon = title.match(/(\d+)\s*개월/);
    const edu = String(r.education || "").replace(/\s*이상/, "↑").replace(/^(대학교?\s*졸업|대학교\(4년\))/, "대졸").trim();
    // 주소 → '서울 강남구'처럼 시·도 + 시·군·구
    const toRegion = (a) => {
      const w = String(a || "").replace(/^\s*대한민국\s*/, "").trim().split(/\s+/);
      const first = (w[0] || "").replace(/(특별시|광역시|특별자치시|특별자치도)$/, "").replace(/^(경기|강원|충청북|충청남|전라북|전라남|경상북|경상남|제주)도$/, "$1")
        .replace("충청북", "충북").replace("충청남", "충남").replace("전라북", "전북").replace("전라남", "전남").replace("경상북", "경북").replace("경상남", "경남");
      return [first, w[1] && /(구|시|군)$/.test(w[1]) ? w[1] : ""].filter(Boolean).join(" ");
    };
    const places = [...new Set((r.addresses || []).map(toRegion).filter(Boolean))];
    let region = places[0] || toRegion(r.address);
    if (places.length > 1) region += " 등"; // 근무지가 여러 곳이면 첫 지역 뒤에 '등'
    const sum = String(r.summary || "");
    const dl = sum.match(/마감일\s*:\s*([^,]+)/);
    const fromSummary = postingDeadline(dl?.[1], koreanCalendarDate());
    const { deadline, rolling } = fromSummary.deadline || fromSummary.rolling
      ? fromSummary : postingDeadline(r.validThrough, koreanCalendarDate());
    const careerM = sum.match(/경력\s*:\s*([^,]+)/);
    // 요약 문구 쪽이 더 자세하면(예: 경력 3년이상) 그쪽을 씀
    let career = String((careerM && /\d/.test(careerM[1]) ? careerM[1] : r.experience) || (careerM ? careerM[1] : "")).trim();
    career = career.replace(/\s*이상/, "↑").replace(/\s+↑/, "↑");
    const etc = /전환형/.test(title) && employment !== "정규직" ? "정규직 전환형" : "";
    return {
      company, role: title, category: guessCategory(company), employment, months: employment === "정규직" ? null : mon ? +mon[1] : null,
      career, education: edu, region, area: regionArea(region), etc, deadline, rolling, recommend: employment === "정규직",
    };
  };
})();
