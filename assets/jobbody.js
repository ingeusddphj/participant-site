// 클립보드의 HTML은 비활성 template에서 읽고 허용된 노드만 새로 만든다.
(function () {
  const maxBytes = 300_000;
  const htmlNS = "http://www.w3.org/1999/xhtml";
  const tags = new Set(("a abbr article b blockquote br caption code col colgroup dd del div dl dt em figcaption figure " +
    "h1 h2 h3 h4 h5 h6 hr i img li main mark ol p pre s section small span strong sub sup table tbody td tfoot th thead tr u ul").split(" "));
  const discard = new Set(("applet audio base button canvas embed form iframe input link meta noscript object script " +
    "select style template textarea video").split(" "));

  function webAddress(value, base, image) {
    if (!value || /[\u0000-\u001f\u007f\\]/.test(value)) return "";
    try {
      const url = new URL(value, base || undefined);
      if (url.protocol !== "https:" && (image || url.protocol !== "http:")) return "";
      if (image && (url.port || !url.hostname.includes(".") || /^(?:\d+\.){3}\d+$|\.(?:local|localhost)\.?$/i.test(url.hostname))) return "";
      return url.hostname && !url.username && !url.password ? url.href : "";
    } catch (_) { return ""; }
  }

  function copyNumber(input, output, name, max) {
    const value = input.getAttribute(name);
    if (value && /^\d{1,5}$/.test(value) && Number(value) >= 1 && Number(value) <= max) output.setAttribute(name, value);
  }

  function jobBodyFragment(html, source) {
    if (typeof html !== "string" || !html.trim()) return null;
    if (html.length > maxBytes || new TextEncoder().encode(html).length > maxBytes) {
      throw new RangeError("공고 본문이 너무 커요. 필요한 부분만 다시 복사해 주세요.");
    }
    const template = document.createElement("template");
    template.innerHTML = html;
    const fragment = document.createDocumentFragment();
    const base = webAddress(source, "", false);
    let count = 0, hasImage = false;

    function copyChildren(input, output, depth) {
      if (depth > 80) throw new RangeError("공고 본문 구조가 너무 복잡해요. 필요한 부분만 다시 복사해 주세요.");
      for (const node of input.childNodes) {
        if (++count > 8000) throw new RangeError("공고 본문 항목이 너무 많아요. 필요한 부분만 다시 복사해 주세요.");
        if (node.nodeType === 3) { output.append(document.createTextNode(node.data)); continue; }
        if (node.nodeType !== 1 || node.namespaceURI !== htmlNS || node.hasAttribute("hidden")) continue;
        const tag = node.localName;
        if (discard.has(tag)) continue;
        if (!tags.has(tag)) { copyChildren(node, output, depth + 1); continue; }

        const clean = document.createElement(tag);
        if (tag === "a") {
          const href = webAddress(node.getAttribute("href"), base, false);
          if (href) {
            clean.setAttribute("href", href);
            clean.target = "_blank";
            clean.rel = "noopener noreferrer";
          }
        }
        if (tag === "img") {
          const src = webAddress(node.getAttribute("src"), base, true);
          if (!src) continue;
          clean.alt = node.getAttribute("alt") || "";
          clean.loading = "lazy";
          clean.referrerPolicy = "no-referrer";
          copyNumber(node, clean, "width", 4000);
          copyNumber(node, clean, "height", 15000);
          clean.setAttribute("src", src);
          hasImage = true;
        }
        if (tag === "td" || tag === "th") {
          copyNumber(node, clean, "colspan", 100);
          copyNumber(node, clean, "rowspan", 100);
        }
        if (tag === "th" && /^(row|col|rowgroup|colgroup)$/.test(node.getAttribute("scope"))) {
          clean.setAttribute("scope", node.getAttribute("scope"));
        }
        if (tag === "col" || tag === "colgroup") copyNumber(node, clean, "span", 100);
        if (tag === "ol") copyNumber(node, clean, "start", 10000);
        copyChildren(node, clean, depth + 1);
        output.append(clean);
      }
    }

    copyChildren(template.content, fragment, 0);
    if (!fragment.textContent.trim() && !hasImage) return null;
    // 저장 시 DOM 직렬화로 길어지는 HTML도 DB와 같은 바이트 한도를 적용한다.
    const serialized = document.createElement("template");
    serialized.content.append(fragment.cloneNode(true));
    if (new TextEncoder().encode(serialized.innerHTML).length > maxBytes) {
      throw new RangeError("공고 본문이 너무 커요. 필요한 부분만 다시 복사해 주세요.");
    }
    return fragment;
  }

  window.jobBodyFragment = jobBodyFragment;
})();
