// INPUT: 服务端按需下发的 __nexusPage.call(op, args)，运行在宿主隔离 world（WKContentWorld / CDP isolated world）。
// OUTPUT: { value } 或 { error }；页面状态文本、可点击坐标、变化探针等纯数据，不向页面暴露任何 Nexus 能力。
// POS: 代码模式的页面侧运行时，三个宿主共用一份。元素 id 与变化计数挂在全局 Symbol 上，
//      同一文档内只初始化一次，导航后随新文档重建（探针的 doc 随之变化，服务端据此判断「已跳转」）。
//      状态格式与点击检查借鉴 browser-use（MIT）的 ax.py，但基于 DOM：WKWebView 拿不到可访问性树。
const __nexusPage = globalThis[Symbol.for("nexus.page.v1")] ??= (() => {
  const CONTROLS = new Set([
    "button", "link", "textbox", "searchbox", "combobox", "listbox", "option", "checkbox", "radio", "switch",
    "slider", "spinbutton", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "treeitem",
  ]);
  const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD", "META", "LINK", "TITLE"]);
  const INPUT_ROLES = {
    checkbox: "checkbox", radio: "radio", button: "button", submit: "button", reset: "button", image: "button",
    range: "slider", search: "searchbox", number: "spinbutton", file: "file", hidden: "",
  };
  const TAG_ROLES = {
    BUTTON: "button", TEXTAREA: "textbox", OPTION: "option", SUMMARY: "button",
    H1: "heading", H2: "heading", H3: "heading", H4: "heading", H5: "heading", H6: "heading",
  };
  const DATE_TYPES = new Set(["date", "time", "datetime-local", "month", "week"]);

  const norm = (value) => String(value ?? "").replace(/[ \t\n\r\f﻿]+/g, " ").trim();
  const fold = (value) => norm(value).toLowerCase();
  const clip = (value, limit) => (value.length > limit ? value.slice(0, limit) + "…" : value);
  const quote = (value) => JSON.stringify(value);

  // ---- 元素 id：同一文档内稳定，state() 之间新出现的元素标 * ----
  const byId = new Map();
  const idOf = new WeakMap();
  let nextId = 1;
  let lastIds = null;

  const idFor = (el) => {
    let id = idOf.get(el);
    if (!id) {
      id = nextId++;
      idOf.set(el, id);
    }
    byId.set(id, new WeakRef(el));
    return id;
  };

  const resolve = (id) => {
    const el = byId.get(Number(id))?.deref();
    if (!el || !el.isConnected) throw new Error(`[${id}] 已不在页面上（页面已变化）；先 state() 取最新 id`);
    return el;
  };

  // ---- 可见性 ----
  const boxed = (el) => {
    while (el && el.parentElement && getComputedStyle(el).display === "contents") el = el.parentElement;
    return el;
  };
  const visible = (el, opacity = true) => {
    if (!el) return false;
    if (typeof el.checkVisibility === "function") {
      return el.checkVisibility({ checkOpacity: opacity, checkVisibilityCSS: true });
    }
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return style.display !== "none" && style.visibility !== "hidden" && (!opacity || style.opacity !== "0") &&
      rect.width > 0 && rect.height > 0;
  };

  // ---- 角色、名称、值、状态 ----
  const implicitRole = (el) => {
    const tag = el.tagName;
    if (tag === "A") return el.hasAttribute("href") ? "link" : "";
    if (tag === "INPUT") {
      const type = (el.getAttribute("type") || "text").toLowerCase();
      return type in INPUT_ROLES ? INPUT_ROLES[type] : "textbox";
    }
    if (tag === "SELECT") return "select";
    if (TAG_ROLES[tag]) return TAG_ROLES[tag];
    if (el.isContentEditable && el.hasAttribute("contenteditable")) return "textbox";
    return "";
  };
  const roleOf = (el) => (el.getAttribute("role") || "").trim().split(/\s+/)[0].toLowerCase() || implicitRole(el);

  const textOfIds = (root, ids) => ids.split(/\s+/)
    .map((id) => root.getElementById?.(id)?.textContent || "")
    .join(" ");

  const nameOf = (el) => {
    const label = el.getAttribute("aria-label");
    if (label) return norm(label);
    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) return norm(textOfIds(el.getRootNode(), labelledBy));
    if (el.tagName === "IMG") return norm(el.getAttribute("alt") || el.getAttribute("title"));
    if (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)) {
      const labels = norm(Array.from(el.labels || []).map((item) => item.innerText).join(" "));
      if (labels) return labels;
      if (["button", "submit", "reset"].includes(el.type)) return norm(el.value || el.getAttribute("title"));
      return norm(el.getAttribute("placeholder") || el.getAttribute("title"));
    }
    return norm(el.innerText || el.getAttribute("title") || el.querySelector?.("img[alt]")?.alt);
  };

  const isPassword = (el) => el.tagName === "INPUT" && el.type === "password";
  const valueOf = (el) => {
    if (el.tagName === "SELECT") return norm(Array.from(el.selectedOptions).map((option) => option.label).join(", "));
    if (el.tagName === "TEXTAREA") return el.value;
    if (el.tagName === "INPUT") {
      if (["checkbox", "radio", "button", "submit", "reset", "image", "file"].includes(el.type)) {
        return el.type === "file" ? Array.from(el.files || []).map((file) => file.name).join(", ") : "";
      }
      return isPassword(el) && el.value ? `<${el.value.length} characters, hidden>` : el.value;
    }
    if (el.isContentEditable) return el.innerText;
    return "";
  };

  const deepActive = () => {
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    while (active?.tagName === "IFRAME") {
      try {
        active = active.contentDocument?.activeElement || active;
        if (active.tagName === "IFRAME") break;
      } catch {
        break;
      }
    }
    return active;
  };

  const statesOf = (el, role) => {
    const states = [];
    if (["checkbox", "radio", "switch", "menuitemcheckbox", "menuitemradio"].includes(role)) {
      const checked = el.tagName === "INPUT" ? el.checked : el.getAttribute("aria-checked") === "true";
      states.push(checked ? "checked" : "unchecked");
    }
    const expanded = el.getAttribute("aria-expanded");
    if (expanded !== null) states.push(expanded === "true" ? "expanded" : "collapsed");
    if (el.getAttribute("aria-selected") === "true" || (role === "option" && el.selected)) states.push("selected");
    if (el.disabled || el.closest?.("[inert]")) states.push("disabled");
    if (deepActive() === el) states.push("focused");
    return states;
  };

  const focusable = (el) => el.hasAttribute("tabindex") && el.tabIndex >= 0;
  const isControl = (el, role) => CONTROLS.has(role) || role === "select" || role === "file" ||
    (focusable(el) && role !== "dialog" && (el.getAttribute("aria-label") || el.isContentEditable));

  const describe = (el) => {
    const role = roleOf(el) || el.tagName.toLowerCase();
    const name = clip(nameOf(el), 60);
    return `[${idFor(el)}] ${role}${name ? " " + quote(name) : ""}`;
  };

  // ---- state()：按页面顺序输出标题、可见文本与控件 ----
  const state = ({ max = 6000 } = {}) => {
    const lines = [];
    const text = [];
    const printed = new Set();
    const previous = lastIds;
    const flush = () => {
      if (text.length) lines.push(text.join(" "));
      text.length = 0;
    };

    const controlLine = (el, role) => {
      const id = idFor(el);
      printed.add(id);
      const name = nameOf(el);
      const value = norm(valueOf(el));
      const states = statesOf(el, role);
      let options = "";
      if (el.tagName === "SELECT") {
        const labels = Array.from(el.options).map((option) => norm(option.label));
        options = "  options: " + labels.slice(0, 5).join(" | ") + (labels.length > 5 ? ` | … ${labels.length - 5} more` : "");
      }
      if (lines.length && lines[lines.length - 1].toLowerCase() === name.toLowerCase()) lines.pop();
      lines.push(
        (previous && !previous.has(id) ? "*" : "") + `[${id}] ${role}` +
        (name ? " " + quote(clip(name, 150)) : "") +
        (value && value !== name ? " = " + quote(clip(value, 100)) : "") +
        (states.length ? " " + states.join(" ") : "") + options,
      );
      return fold(`${clip(name, 150)} ${value}`);
    };

    const walkChildren = (node, inside) => {
      if (node.shadowRoot) {
        for (const child of node.shadowRoot.childNodes) walk(child, inside);
        return;
      }
      if (node.tagName === "SLOT") {
        for (const child of node.assignedNodes({ flatten: true })) walk(child, inside);
        return;
      }
      for (const child of node.childNodes) walk(child, inside);
    };

    const walk = (node, inside) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const value = norm(node.data);
        if (!value || inside.includes(fold(value))) return;
        if (visible(boxed(node.parentElement))) text.push(value);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) {
        if (node.nodeType === Node.DOCUMENT_FRAGMENT_NODE) walkChildren(node, inside);
        return;
      }
      const el = node;
      if (SKIP_TAGS.has(el.tagName) || el.getAttribute("aria-hidden") === "true") return;
      const style = getComputedStyle(el);
      if (style.display === "none") return;
      if (el.tagName === "IFRAME") {
        flush();
        let doc = null;
        try {
          doc = el.contentDocument;
        } catch {
          doc = null;
        }
        if (doc?.body) {
          lines.push(`--- frame ${doc.location.href} ---`);
          walk(doc.body, "");
          flush();
          lines.push("--- end frame ---");
        } else if (visible(el, false)) {
          lines.push(`[${idFor(el)}] iframe ${quote(clip(norm(el.title || el.src), 80))} (cross-origin: not readable; screenshot() to see it)`);
        }
        return;
      }
      const role = roleOf(el);
      if (role === "heading") {
        const name = nameOf(el);
        if (name && visible(el)) {
          flush();
          lines.push("## " + clip(name, 150));
          walkChildren(el, fold(name));
          flush();
          return;
        }
      }
      if (isControl(el, role) && visible(el, role !== "select" && role !== "checkbox" && role !== "radio")) {
        flush();
        const said = controlLine(el, role);
        if (el.tagName !== "SELECT" && el.tagName !== "INPUT" && el.tagName !== "TEXTAREA") {
          walkChildren(el, `${inside} ${said}`);
          flush();
        }
        return;
      }
      const block = !style.display.startsWith("inline") && style.display !== "contents";
      if (block) flush();
      walkChildren(el, inside);
      if (block) flush();
    };

    const root = document.body || document.documentElement;
    if (root) walk(root, "");
    flush();

    // 自定义上传控件常把 file input 藏起来，它的 id 仍可用于上传。
    for (const input of document.querySelectorAll("input[type=file]")) {
      const id = idFor(input);
      if (!printed.has(id)) {
        printed.add(id);
        lines.unshift(`[${id}] file ${quote(nameOf(input) || input.name || input.id)} (hidden)`);
      }
    }
    lastIds = printed;

    // 超长时保留开头 80% 与结尾 20%：弹窗的「确定/提交」通常在最后。
    const fit = (source, budget) => {
      let size = 0;
      for (let index = 0; index < source.length; index += 1) {
        size += source[index].length + 1;
        if (size > budget) return index;
      }
      return source.length;
    };
    let body = lines;
    if (fit(lines, max) < lines.length) {
      const head = fit(lines, max * 0.8);
      const tail = fit([...lines].reverse(), max * 0.2);
      body = [
        ...lines.slice(0, head),
        `... ${lines.length - head - tail} lines cut here (state({max: 30000}) or text() for more)`,
        ...lines.slice(lines.length - tail),
      ];
    }
    return { url: location.href, title: document.title, text: body.join("\n"), empty: lines.length === 0 };
  };

  // ---- 变化探针：URL、文档身份、DOM 变化计数与表单事件 ----
  const watch = { doc: Math.random(), n: 0, last: performance.now(), frames: new WeakSet() };
  const observe = (doc, counted) => {
    if (watch.frames.has(doc)) return;
    watch.frames.add(doc);
    if (counted) {
      watch.n += 1;
      watch.last = performance.now();
    }
    const styled = new WeakMap();
    new MutationObserver((records) => {
      const now = performance.now();
      let real = false;
      for (const record of records) {
        // 重写同值属性不算变化；style 变化在同一元素 200ms 内只记一次，动画循环会安静下来。
        if (record.attributeName && record.oldValue === record.target.getAttribute(record.attributeName)) continue;
        if (record.attributeName !== "style") real = true;
        else if (now - (styled.get(record.target) ?? -1e9) > 200) real = true;
        if (record.attributeName === "style") styled.set(record.target, now);
      }
      if (real) {
        watch.n += 1;
        watch.last = now;
      }
    }).observe(doc, { subtree: true, childList: true, attributes: true, attributeOldValue: true, characterData: true });
    for (const type of ["input", "change"]) doc.addEventListener(type, () => { watch.n += 1; }, true);
  };
  const frameDocs = (win, out = []) => {
    for (let index = 0; index < win.frames.length; index += 1) {
      try {
        const doc = win.frames[index].document;
        if (doc) {
          out.push(doc);
          frameDocs(win.frames[index], out);
        }
      } catch {
        // 跨源 frame 不可观察
      }
    }
    return out;
  };
  observe(document, false);
  const probe = () => {
    for (const doc of frameDocs(window)) observe(doc, true);
    return {
      doc: watch.doc,
      n: watch.n,
      idle: performance.now() - watch.last,
      ready: document.readyState,
      url: location.href,
      title: document.title,
    };
  };

  // ---- 点击坐标：滚动入视口、检查遮挡，给出精确失败原因 ----
  const element = (id) => {
    const node = resolve(id);
    return node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
  };
  const textField = (node) => node && (["INPUT", "TEXTAREA"].includes(node.tagName) || node.isContentEditable);
  const measure = (el, editableCover) => {
    const rect = el.getBoundingClientRect();
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    const win = el.ownerDocument.defaultView;
    if (!rect.width || !rect.height || x < 0 || y < 0 || x >= win.innerWidth || y >= win.innerHeight) {
      return { outside: true };
    }
    let hit = el.getRootNode().elementFromPoint(x, y);
    let covered = !el.contains(hit) &&
      !(hit && hit.contains(el) && hit.tagName === "LABEL") &&
      !(editableCover && textField(el) && textField(hit));
    // 同源 iframe 内的元素要加上各级 frame 的内容区偏移，换算成顶层视口坐标；
    // 每上升一层都在父文档里再做一次命中检查：父页面的弹层可能盖住整个 iframe，真实点击会落到弹层上。
    let px = x;
    let py = y;
    for (let frameWin = win; frameWin && frameWin.frameElement; frameWin = frameWin.parent) {
      const frame = frameWin.frameElement;
      const frameRect = frame.getBoundingClientRect();
      const frameStyle = getComputedStyle(frame);
      px += frameRect.x + frame.clientLeft + parseFloat(frameStyle.paddingLeft);
      py += frameRect.y + frame.clientTop + parseFloat(frameStyle.paddingTop);
      const parentWin = frameWin.parent;
      if (px < 0 || py < 0 || px >= parentWin.innerWidth || py >= parentWin.innerHeight) return { outside: true };
      if (!covered) {
        const outer = frame.getRootNode().elementFromPoint(px, py);
        if (outer !== frame) {
          covered = true;
          hit = outer;
        }
      }
    }
    return { x: px, y: py, covered, hit };
  };
  const coverName = (hit) => {
    for (let node = hit; node && node !== document.body; node = node.parentElement) {
      const role = roleOf(node);
      if (role === "dialog" || role === "alertdialog" || node.tagName === "DIALOG" || node.getAttribute("aria-label")) {
        return describe(node);
      }
    }
    if (!hit) return "another element";
    return `[${idFor(hit)}] ${roleOf(hit) || hit.tagName.toLowerCase()} ${quote(clip(norm(hit.innerText), 60))}`;
  };
  const point = ({ id, editableCover = false }) => {
    const el = element(id);
    if (el.matches(":disabled") || el.closest("[inert]")) throw new Error("目标处于 disabled 状态");
    if (el.matches("input[type=file]")) throw new Error("这是文件选择框，点击只会打开系统对话框；改用上传能力");
    if (!visible(el)) throw new Error("目标不可见");
    el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    let spot = measure(el, editableCover);
    if (spot.outside || spot.covered) {
      // 固定页头/页脚压在视口边缘的目标上：居中后通常就露出来了。
      el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      spot = measure(el, editableCover);
    }
    if (spot.outside) throw new Error("目标不在视口内");
    if (spot.covered) throw new Error(`目标被 ${coverName(spot.hit)} 挡住，什么都没点`);
    return { x: spot.x, y: spot.y };
  };

  // ---- 输入辅助 ----
  const kind = ({ id }) => {
    const el = element(id);
    if (el.matches(":disabled") || el.closest("[inert]")) throw new Error("目标处于 disabled 状态");
    if (!visible(el, false)) throw new Error("目标不可见");
    return { tag: el.tagName, type: (el.type || "").toLowerCase(), password: isPassword(el), date: el.tagName === "INPUT" && DATE_TYPES.has(el.type) };
  };

  const select = ({ id, want }) => {
    const el = element(id);
    const n = (value) => fold(value);
    const options = Array.from(el.options).filter((option) => !option.disabled);
    const prefixed = options.filter((option) => n(option.label).startsWith(n(want)));
    const option = options.find((item) => n(item.label) === n(want) || n(item.value) === n(want)) ??
      (prefixed.length === 1 ? prefixed[0] : undefined);
    if (!option) {
      const listed = (prefixed.length > 1 ? prefixed : options).slice(0, 40).map((item) => item.label).join(" | ");
      throw new Error(`${prefixed.length > 1 ? "多个选项以此开头" : "没有选项"} ${quote(want)}。可选: ${listed}`);
    }
    el.value = option.value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return option.label;
  };

  const setDate = ({ id, value }) => {
    const el = element(id);
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    const old = el.value;
    setter.call(el, value);
    if (el.value !== value) {
      setter.call(el, old);
      throw new Error("日期/时间值无效：请用 ISO 格式，如 2026-12-02、14:30");
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return value;
  };

  // 选中焦点控件（或 id 对应控件）的全部内容，随后插入的文本即替换原值。
  const selectAll = ({ id }) => {
    let el = id ? element(id) : deepActive();
    if (id && deepActive() !== el) el.focus({ preventScroll: true });
    el = deepActive() || el;
    if (typeof el.select === "function" && ["INPUT", "TEXTAREA"].includes(el.tagName)) {
      el.select();
    } else if (el.isContentEditable) {
      const range = el.ownerDocument.createRange();
      range.selectNodeContents(el);
      const selection = el.ownerDocument.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }
    return el.tagName;
  };

  const valueNow = (el) => (el.isContentEditable ? el.innerText : (el.value ?? ""));
  const typed = ({ id }) => {
    const el = element(id);
    const active = deepActive();
    // 组合框点击后常把焦点移到自己的浮层输入框，这时读浮层的值。
    const moved = Boolean(active && active !== el && !el.contains(active) && textField(active));
    return { moved, value: valueNow(moved ? active : el) };
  };
  const focusMoved = ({ id }) => typed({ id }).moved;

  // ---- 滚动、查询与正文 ----
  const scrollable = () => {
    let best = null;
    let area = 0;
    for (const el of document.querySelectorAll("*")) {
      if (el.scrollHeight <= el.clientHeight + 4) continue;
      const overflow = getComputedStyle(el).overflowY;
      if (overflow !== "auto" && overflow !== "scroll") continue;
      const size = el.clientWidth * el.clientHeight;
      if (size > area && visible(el, false)) {
        best = el;
        area = size;
      }
    }
    return best;
  };
  // pages：没有 dy 时按「屏」滚动，-1 即向上一屏。
  const scroll = ({ id, dy, pages = 1 }) => {
    if (id) {
      const el = element(id);
      if (dy === undefined || dy === null) el.scrollIntoView({ block: "center", behavior: "instant" });
      else el.scrollBy({ top: dy, behavior: "instant" });
      return { top: Math.round(el.scrollTop) };
    }
    const amount = dy ?? Math.round(innerHeight * 0.8 * pages);
    const before = scrollY;
    window.scrollBy({ top: amount, behavior: "instant" });
    if (scrollY === before) {
      // 页面本身不滚动（应用式布局）：滚动最大的可滚动容器。
      const box = scrollable();
      if (box) {
        const start = box.scrollTop;
        box.scrollBy({ top: amount, behavior: "instant" });
        return { top: Math.round(box.scrollTop), moved: box.scrollTop !== start, container: describe(box) };
      }
    }
    const bottom = Math.ceil(scrollY + innerHeight) >= document.documentElement.scrollHeight;
    return { top: Math.round(scrollY), moved: scrollY !== before, bottom };
  };

  const query = ({ selector, text }) => {
    const wantText = text ? fold(text) : "";
    if (selector) {
      if (!wantText) {
        const el = document.querySelector(selector);
        return { found: Boolean(el), visible: Boolean(el && visible(el)), id: el ? idFor(el) : 0 };
      }
      let firstMatch = null;
      for (const el of document.querySelectorAll(selector)) {
        if (!fold(el.innerText || "").includes(wantText)) continue;
        if (visible(el)) return { found: true, visible: true, id: idFor(el) };
        if (!firstMatch) firstMatch = el;
      }
      return { found: Boolean(firstMatch), visible: false, id: firstMatch ? idFor(firstMatch) : 0 };
    }
    const found = fold(document.body?.innerText || "").includes(wantText);
    return { found, visible: found };
  };

  const pageText = ({ max = 20000, id }) => {
    const root = id ? element(id) : document.body || document.documentElement;
    const full = root?.innerText || "";
    return { text: full.slice(0, max), total: full.length };
  };

  const ops = {
    state, probe, point, kind, select, setDate, selectAll, typed, focusMoved, scroll, query, text: pageText,
    describe: ({ id }) => describe(element(id)),
  };
  return {
    call(op, args) {
      try {
        const handler = ops[op];
        if (!handler) throw new Error("页面运行时不支持 " + op);
        const value = handler(args || {});
        return { value: value === undefined ? null : value };
      } catch (error) {
        return { error: String(error && error.message ? error.message : error) };
      }
    },
  };
})();
