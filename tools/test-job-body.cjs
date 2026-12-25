const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const chrome = process.argv[2];
if (!chrome) throw new Error("Usage: node tools/test-job-body.cjs <Chrome or Edge executable>");
const root = path.resolve(__dirname, "..");
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "participant-job-body-"));
const harness = path.join(directory, "test.html");

function browserTest() {
  window.SITE_CONFIG = { supabaseUrl: "https://unused.test", supabaseAnonKey: "synthetic" };
  let rows = [];
  let stored;
  window.supabase = {
    createClient: () => ({
      auth: { onAuthStateChange: (callback) => setTimeout(() => callback("INITIAL_SESSION", {}), 0) },
      rpc: async () => ({ data: true }),
      from(table) {
        const query = {
          select: () => query,
          eq: () => query,
          order: () => query,
          limit: () => query,
          maybeSingle: async () => ({ data: null }),
          then: (resolve) => resolve({ data: table === "jobs" ? rows : [] }),
          insert: async (records) => {
            stored = records[0];
            rows = [{ ...stored, id: "synthetic", visible: true }];
            return { data: rows };
          },
          update(record) {
            return { eq: async () => {
              stored = record;
              rows = [{ ...rows[0], ...stored }];
              return { data: rows };
            } };
          },
        };
        return query;
      },
    }),
  };

  window.addEventListener("load", async () => {
    const get = (selector, element = document) => element.querySelector(selector);
    const check = (condition, message) => { if (!condition) throw new Error(message); };
    const until = async (condition, message) => {
      for (let attempt = 0; attempt < 50; attempt++) {
        if (condition()) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error(message);
    };
    const paste = (element, text, html) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", text);
      if (html) clipboardData.setData("text/html", html);
      element.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    };
    const result = document.createElement("pre");
    result.id = "job-body-test";
    document.body.append(result);
    try {
      await until(() => get("[data-blank]"), "Admin jobs did not load");
      get('[data-tab="jobs"]').click();
      const jobsPanel = get('[data-panel="jobs"]');
      const input = get("[data-rich-paste]", jobsPanel);
      const text = "[가상기업] 채용 인턴\n근무지역\n서울\n접수기간\n2099.12.21 ~ 2100.01.03";
      const html = [
        '<base href="https://ignored.example.test/"><article id="admin" onclick="void 0">',
        '<h2>업무</h2><p>정상 <strong>본문</strong></p><ul><li>지원 조건</li></ul>',
        '<table><caption>모집</caption><tr><th scope="col" colspan="2">직무</th></tr><tr><td rowspan="2">가</td><td>나</td></tr></table>',
        '<figure><img src="https://cdn.example.test/ad.png" alt="채용 안내" onerror="void 0" srcset="ignored" style="display:none"><figcaption>안내</figcaption></figure>',
        '<a href="https://apply.example.test/path?a=1&amp;b=2" ping="https://ignored.example.test">지원</a>',
        '<a href="/application">상대 주소</a><a href="java&#x09;script:void 0">위험한 주소</a>',
        '<a href="https://user@example.test/">자격 증명 포함</a><img src="data:image/svg+xml,no">',
        '<img src="blob:https://example.test/id"><img src="http://example.test/plain.png">',
        '<script>window.unexpected = true</' + 'script><style>p { display:none }</style>',
        '<svg><foreignObject><div>숨길 외부 요소</div></foreignObject></svg>',
        '<iframe srcdoc="embedded"></iframe><form><input name="link"></form><p hidden>숨긴 내용</p></article>',
      ].join("");

      paste(input, text);
      check(!get(".job-edit", jobsPanel), "Plain clipboard should use the summary workflow");
      paste(input, text, html);
      const card = get(".job-edit", jobsPanel);
      const field = (key) => get('[data-k="' + key + '"]', card);
      const preview = get("[data-body-preview]", card);
      check(field("company").value === "가상기업" && field("employment").value === "인턴", "Missing summary fields");
      check(field("deadline").value === "2100-01-03", "Incorrect deadline");
      check(field("link").value === "", "A body link was mistaken for the source URL");

      function checkBody(box) {
        check(get("article h2", box)?.textContent === "업무", "Heading or nesting was lost");
        check(get("p strong", box)?.textContent === "본문" && get("ul > li", box), "Text or list was lost");
        check(get("table caption", box) && get("th[colspan='2'][scope='col']", box) && get("td[rowspan='2']", box), "Table structure was lost");
        check(get("figure img[alt='채용 안내'][referrerpolicy='no-referrer']", box)?.getAttribute("src") === "https://cdn.example.test/ad.png", "Safe image was lost");
        check(box.querySelectorAll("img").length === 1, "An unsafe image was retained");
        check(get("a[href^='https://apply.example.test'][target='_blank'][rel='noopener noreferrer']", box), "Safe link was lost");
        check(!get("script, style, svg, iframe, form, input, base, [id], [onclick], [onerror], [style], [srcset], [ping]", box), "Disallowed markup was inserted");
        check(![...box.querySelectorAll("a[href]")].some((a) => !a.href.startsWith("https:") || a.href.includes("@")), "An unsafe link was retained");
        check(!box.textContent.includes("숨긴 내용") && !window.unexpected, "Discarded content was inserted");
      }
      checkBody(preview);
      check(preview.querySelectorAll("a[href]").length === 1, "Relative URL used the copied base tag");
      field("link").value = "https://linkareer.com/activity/100";
      paste(get("[data-rich-paste]", card), text, html);
      check(get("a[href='https://linkareer.com/application']", preview), "Relative URL did not use the source URL");
      paste(get("[data-rich-paste]", card), "", "한".repeat(100001));
      checkBody(preview);
      get("[data-save]", jobsPanel).click();
      await until(() => stored?.body_html, "Sanitized HTML was not sent in the insert");
      check(stored.link === field("link").value, "Source URL was not retained");

      const listing = document.createElement("div");
      document.body.append(listing);
      renderJobs(listing, [rows[0], {
        ...rows[0], id: "recent", role: "마감된 공고", deadline: jobToday(Date.now() - 86400000), body_html: "<p>지난 공고 본문</p>",
      }, {
        ...rows[0], id: "legacy", role: "기존 공고", body_html: null,
      }]);
      const allRows = [...listing.querySelectorAll("details.job")];
      check(allRows.length === 3, "Live, closed or legacy posting was omitted");
      const publicBody = get("[data-job-body]", allRows[0]);
      check(publicBody.hidden && !publicBody.children.length, "Body loaded before expansion");
      allRows[0].open = true;
      await until(() => !publicBody.hidden, "Public body did not expand");
      checkBody(publicBody);
      allRows[2].open = true;
      await until(() => get("[data-job-body]", allRows[2]).textContent === "지난 공고 본문", "Closed row used the wrong body");
      check(!get("[data-job-body]", allRows[1]), "Legacy row should have no body placeholder");

      await until(() => get("[data-edit]", jobsPanel), "Saved row did not appear");
      get("[data-edit]", jobsPanel).click();
      checkBody(get("[data-body-preview]", jobsPanel));
      get("[data-remove-body]", jobsPanel).click();
      get("[data-save]", jobsPanel).click();
      await until(() => stored.body_html === null, "Body removal was not saved");
      result.textContent = "JOB_BODY_TEST_PASS";
    } catch (error) {
      result.textContent = "JOB_BODY_TEST_FAIL " + error.stack;
    }
  });
}

try {
  const page = fs.readFileSync(path.join(root, "admin.html"), "utf8")
    .replace(/<script src="https:[^"]+"><\/script>/g, "")
    .replace(/<script src="assets\/config\.js[^"]*"><\/script>/, "")
    .replace(/<head>/, () => '<head><meta http-equiv="Content-Security-Policy" content="connect-src \'none\'; img-src \'none\'; frame-src \'none\'">' +
      '<base href="' + pathToFileURL(root + path.sep).href + '">')
    .replace(/<script src="assets\/admin\.js/, () => '<script src="assets/jobs.js"></script><script>(' + browserTest.toString() + ')();</script><script src="assets/admin.js');
  fs.writeFileSync(harness, page);
  const browser = spawnSync(chrome, [
    "--headless", "--disable-background-networking", "--disable-extensions", "--no-first-run", "--no-default-browser-check",
    "--user-data-dir=" + path.join(directory, "profile"), "--virtual-time-budget=7500", "--dump-dom", pathToFileURL(harness).href,
  ], { encoding: "utf8", timeout: 20000, maxBuffer: 3_000_000 });
  if (browser.error) throw browser.error;
  const result = browser.stdout.match(/<pre id="job-body-test">([\s\S]*?)<\/pre>/)?.[1];
  assert.equal(browser.status, 0, browser.stderr);
  assert.equal(result, "JOB_BODY_TEST_PASS", result || browser.stderr);
  console.log("공고 본문 브라우저 테스트 통과: 붙여넣기, 미리보기, 저장, 참여자 상세, 기존 행, 본문 삭제");
} finally {
  if (path.dirname(path.resolve(directory)) === path.resolve(os.tmpdir()) && path.basename(directory).startsWith("participant-job-body-")) {
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}
