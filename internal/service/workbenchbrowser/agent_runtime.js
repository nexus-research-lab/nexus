// INPUT: run(action, params)：服务端为每个页面动作下发的函数体脚本，运行在宿主隔离 world（macOS WKContentWorld / Windows CDP isolated world）。
// OUTPUT: 可序列化结果对象；失败统一返回 { error }，不向页面暴露任何 Nexus 能力。
// POS: 工作台浏览器的页面侧运行时：DOM 可访问性快照与 @e 引用、合成指针/键盘输入、填表与正文提取。
//      状态挂在全局 Symbol 上，同一文档内多次下发只初始化一次，导航后自然重建。
const __nexusAgentRuntime = globalThis[Symbol.for("nexus.agent.runtime.v1")] ??= (() => {
  const MAX_NODES = 400;
  const MAX_TEXT = 120;
  const DEFAULT_CONTENT_CHARS = 12000;
  const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD", "META", "LINK", "svg", "SVG"]);
  const INTERACTIVE_ROLES = new Set([
    "button", "link", "textbox", "searchbox", "checkbox", "radio", "combobox", "listbox", "option",
    "slider", "spinbutton", "switch", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "treeitem",
  ]);
  const CONTEXT_ROLES = new Set([
    "heading", "dialog", "alertdialog", "alert", "main", "navigation", "form", "banner", "contentinfo",
    "region", "table", "list", "img",
  ]);
  const TEXT_NAMED_ROLES = new Set(["heading", "paragraph", "listitem", "alert", "img"]);
  const INTERACTIVE_SELECTOR = "a[href],button,input,select,textarea,[contenteditable],[role=button],[role=link]," +
    "[role=checkbox],[role=radio],[role=switch],[role=tab],[role=menuitem],[role=option],[role=textbox],[role=combobox]";
  const INPUT_ROLES = {
    checkbox: "checkbox", radio: "radio", button: "button", submit: "button", reset: "button", image: "button",
    range: "slider", search: "searchbox", number: "spinbutton", hidden: "",
  };
  const TAG_ROLES = {
    BUTTON: "button", TEXTAREA: "textbox", OPTION: "option", NAV: "navigation", MAIN: "main", HEADER: "banner",
    FOOTER: "contentinfo", FORM: "form", DIALOG: "dialog", TABLE: "table", UL: "list", OL: "list", LI: "listitem",
    SUMMARY: "button", P: "paragraph", H1: "heading", H2: "heading", H3: "heading", H4: "heading", H5: "heading",
    H6: "heading",
  };
  const isMac = /Mac/i.test(navigator.platform || navigator.userAgent);

  const refs = new Map();
  const refOf = new WeakMap();
  let nextRef = 1;

  const compact = (value, limit = MAX_TEXT) => {
    const text = String(value ?? "").replace(/\s+/g, " ").trim();
    return text.length > limit ? text.slice(0, limit - 1) + "…" : text;
  };

  const implicitRole = (el) => {
    const tag = el.tagName;
    if (tag === "A") return el.hasAttribute("href") ? "link" : "";
    if (tag === "INPUT") {
      const type = (el.getAttribute("type") || "text").toLowerCase();
      return type in INPUT_ROLES ? INPUT_ROLES[type] : "textbox";
    }
    if (tag === "SELECT") return el.multiple || el.size > 1 ? "listbox" : "combobox";
    if (tag === "IMG") return el.getAttribute("alt") === "" ? "" : "img";
    if (tag === "SECTION") return el.hasAttribute("aria-label") || el.hasAttribute("aria-labelledby") ? "region" : "";
    if (TAG_ROLES[tag]) return TAG_ROLES[tag];
    if (el.isContentEditable && el.hasAttribute("contenteditable")) return "textbox";
    return "";
  };

  const roleOf = (el) => (el.getAttribute("role") || "").trim().split(/\s+/)[0] || implicitRole(el);

  const textOfIds = (ids) => ids.split(/\s+/)
    .map((id) => document.getElementById(id)?.innerText || "")
    .join(" ");

  const nameOf = (el, role) => {
    const label = el.getAttribute("aria-label");
    if (label) return label;
    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) return textOfIds(labelledBy);
    if (el.tagName === "IMG") return el.getAttribute("alt") || el.getAttribute("title") || "";
    if (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT") {
      const labels = Array.from(el.labels || []).map((item) => item.innerText).join(" ");
      if (labels.trim()) return labels;
      if (["button", "submit", "reset"].includes(el.type)) return el.value || el.getAttribute("title") || "";
      return el.getAttribute("placeholder") || el.getAttribute("title") || "";
    }
    // 地标与容器（main/form/list/table…）只接受显式名称，否则会把整片后代文本当名字，淹没快照。
    if (INTERACTIVE_ROLES.has(role) || TEXT_NAMED_ROLES.has(role)) {
      return el.innerText || el.getAttribute("title") || "";
    }
    return el.getAttribute("title") || "";
  };

  const valueOf = (el) => {
    if (el.tagName === "SELECT") return Array.from(el.selectedOptions).map((option) => option.text).join(", ");
    if (el.tagName === "TEXTAREA") return el.value;
    if (el.tagName === "INPUT" && !["checkbox", "radio", "button", "submit", "reset", "image"].includes(el.type)) {
      return el.type === "password" && el.value ? "••••" : el.value;
    }
    return "";
  };

  const statesOf = (el, role) => {
    const states = [];
    if (el.disabled || el.getAttribute("aria-disabled") === "true") states.push("disabled");
    if (document.activeElement === el) states.push("focused");
    if (role === "checkbox" || role === "radio" || role === "switch") {
      const checked = el.tagName === "INPUT" ? el.checked : el.getAttribute("aria-checked") === "true";
      states.push(checked ? "checked" : "checked=false");
    }
    if (role === "option" && (el.selected || el.getAttribute("aria-selected") === "true")) states.push("selected");
    const expanded = el.getAttribute("aria-expanded");
    if (expanded !== null) states.push(expanded === "true" ? "expanded" : "expanded=false");
    if (role === "heading") {
      const level = el.getAttribute("aria-level") || (/^H([1-6])$/.exec(el.tagName) || [])[1];
      if (level) states.push("level=" + level);
    }
    return states;
  };

  const refFor = (el) => {
    let ref = refOf.get(el);
    if (!ref) {
      ref = "@e" + nextRef++;
      refOf.set(el, ref);
    }
    refs.set(ref, new WeakRef(el));
    return ref;
  };

  const directText = (el) => Array.from(el.childNodes)
    .filter((node) => node.nodeType === Node.TEXT_NODE)
    .map((node) => node.textContent)
    .join(" ");

  const hasArea = (el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  const snapshot = () => {
    const lines = [];
    let total = 0;
    refs.clear();
    const emit = (depth, parts) => {
      total += 1;
      if (lines.length < MAX_NODES) lines.push("  ".repeat(Math.min(depth, 8)) + "- " + parts.filter(Boolean).join(" "));
    };
    const visit = (el, depth) => {
      if (SKIP_TAGS.has(el.tagName) || el.getAttribute("aria-hidden") === "true") return;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return;
      const role = roleOf(el);
      let childDepth = depth;
      if (role && role !== "none" && role !== "presentation" && role !== "generic" && hasArea(el)) {
        const interactive = INTERACTIVE_ROLES.has(role);
        const name = compact(nameOf(el, role));
        const value = compact(valueOf(el));
        if (interactive || CONTEXT_ROLES.has(role) || name || value) {
          const states = statesOf(el, role);
          emit(depth, [
            interactive ? refFor(el) : "",
            role,
            name ? JSON.stringify(name) : "",
            value && value !== name ? "value=" + JSON.stringify(value) : "",
            states.length ? "[" + states.join(", ") + "]" : "",
          ]);
          childDepth = depth + 1;
          // 交互控件与标题的文字已经进入 name，不再逐段展开子文本。
          if (interactive || role === "heading" || role === "paragraph" || role === "listitem") {
            for (const child of el.children) {
              if (child.matches(INTERACTIVE_SELECTOR) || child.querySelector(INTERACTIVE_SELECTOR)) visit(child, childDepth);
            }
            return;
          }
        }
      } else {
        const text = compact(directText(el));
        if (text.length > 1 && hasArea(el)) emit(depth, ["text", JSON.stringify(text)]);
      }
      for (const child of el.children) visit(child, childDepth);
      if (el.shadowRoot) for (const child of el.shadowRoot.children) visit(child, childDepth);
    };
    const root = document.body || document.documentElement;
    if (root) visit(root, 0);
    return {
      snapshot: lines.join("\n"),
      nodes: lines.length,
      total_nodes: total,
      refs: refs.size,
      truncated: total > lines.length,
    };
  };

  const deepQuery = (selector, root = document) => {
    const found = root.querySelector(selector);
    if (found) return found;
    for (const host of root.querySelectorAll("*")) {
      if (host.shadowRoot) {
        const nested = deepQuery(selector, host.shadowRoot);
        if (nested) return nested;
      }
    }
    return null;
  };

  const resolve = (params) => {
    const selector = String(params.selector ?? params.ref ?? "").trim();
    if (!selector) throw new Error("需要 selector 或 snapshot 返回的 @e 引用");
    if (/^@?e\d+$/.test(selector)) {
      const key = selector.startsWith("@") ? selector : "@" + selector;
      const el = refs.get(key)?.deref();
      if (!el || !el.isConnected) throw new Error("引用 " + key + " 已失效，请重新 snapshot");
      return el;
    }
    const el = deepQuery(selector);
    if (!el) throw new Error("找不到元素: " + selector);
    return el;
  };

  const hasPoint = (params) => Number.isFinite(params.x) && Number.isFinite(params.y);

  const targetOf = (params) => {
    if (params.selector || params.ref) {
      const el = resolve(params);
      el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      const rect = el.getBoundingClientRect();
      return { el, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
    if (hasPoint(params)) {
      const el = document.elementFromPoint(params.x, params.y);
      if (!el) throw new Error("坐标 (" + params.x + ", " + params.y + ") 处没有元素");
      return { el, x: params.x, y: params.y };
    }
    throw new Error("需要 selector/@e 引用或 x/y 坐标");
  };

  const BUTTON_CODES = { left: 0, middle: 1, right: 2, back: 3, forward: 4 };

  const mouseInit = (x, y, button, buttons, detail) => ({
    bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button, buttons, detail, view: window,
  });

  const pointer = (type, init) => new PointerEvent(type, { ...init, pointerId: 1, pointerType: "mouse", isPrimary: true });

  const hover = ({ el, x, y }) => {
    const init = mouseInit(x, y, 0, 0, 0);
    for (const type of ["pointerover", "pointerenter", "pointermove"]) el.dispatchEvent(pointer(type, init));
    for (const type of ["mouseover", "mouseenter", "mousemove"]) el.dispatchEvent(new MouseEvent(type, init));
  };

  const press = (target, buttonName, detail) => {
    const { el, x, y } = target;
    const button = BUTTON_CODES[buttonName] ?? 0;
    const down = mouseInit(x, y, button, 1 << button, detail);
    const up = mouseInit(x, y, button, 0, detail);
    el.dispatchEvent(pointer("pointerdown", down));
    el.dispatchEvent(new MouseEvent("mousedown", down));
    if (typeof el.focus === "function") el.focus({ preventScroll: true });
    el.dispatchEvent(pointer("pointerup", up));
    el.dispatchEvent(new MouseEvent("mouseup", up));
    if (button === 0) el.dispatchEvent(new MouseEvent("click", up));
    if (button === 1) el.dispatchEvent(new MouseEvent("auxclick", up));
    if (button === 2) el.dispatchEvent(new MouseEvent("contextmenu", up));
  };

  const click = (params, clicks = Number(params.click_count) || 1) => {
    const target = targetOf(params);
    if (target.el.disabled) throw new Error("目标元素处于 disabled 状态");
    hover(target);
    for (let index = 1; index <= clicks; index += 1) press(target, params.button || "left", index);
    if (clicks === 2) target.el.dispatchEvent(new MouseEvent("dblclick", mouseInit(target.x, target.y, 0, 0, 2)));
    return { clicked: true, tag: target.el.tagName.toLowerCase() };
  };

  const nativeValueSetter = (el) => {
    let proto = Object.getPrototypeOf(el);
    while (proto) {
      const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
      if (descriptor?.set) return descriptor.set;
      proto = Object.getPrototypeOf(proto);
    }
    return null;
  };

  // 走原型链上的原生 setter 再派发 input/change，受控组件（React 等）才能感知到值变化。
  const setValue = (el, value) => {
    const setter = nativeValueSetter(el);
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: value }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };

  const insertText = (el, text) => {
    if (el.isContentEditable) {
      el.focus();
      if (!document.execCommand("insertText", false, text)) el.textContent += text;
      return;
    }
    if (typeof el.setRangeText === "function" && el.selectionStart !== null) {
      el.setRangeText(text, el.selectionStart, el.selectionEnd, "end");
      el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: text }));
      return;
    }
    setValue(el, String(el.value ?? "") + text);
  };

  const fill = (params) => {
    const el = resolve(params);
    const value = String(params.value ?? "");
    el.scrollIntoView({ block: "center", behavior: "instant" });
    el.focus();
    if (el.tagName === "SELECT") return selectOption({ ...params, values: [value] });
    if (el.isContentEditable) {
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      if (!document.execCommand("insertText", false, value)) el.textContent = value;
    } else if ("value" in el) {
      setValue(el, value);
    } else {
      throw new Error("目标元素不可填写: " + el.tagName.toLowerCase());
    }
    return { filled: true };
  };

  const setChecked = (params, checked) => {
    const el = resolve(params);
    const current = el.tagName === "INPUT" ? el.checked : el.getAttribute("aria-checked") === "true";
    if (current !== checked) click(params, 1);
    const next = el.tagName === "INPUT" ? el.checked : el.getAttribute("aria-checked") === "true";
    return { checked: next };
  };

  const selectOption = (params) => {
    const el = resolve(params);
    if (el.tagName !== "SELECT") throw new Error("select_option 需要 <select> 元素");
    const wanted = (Array.isArray(params.values) ? params.values : [params.value]).map((item) => String(item ?? ""));
    const matched = [];
    for (const option of el.options) {
      const hit = wanted.includes(option.value) || wanted.includes(option.text.trim());
      if (hit) matched.push(option.value);
      if (el.multiple || hit) option.selected = hit;
    }
    if (!matched.length) throw new Error("没有匹配的选项: " + wanted.join(", "));
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return { selected: matched };
  };

  const scroll = (params) => {
    const dx = Number(params.delta_x) || 0;
    const dy = Number(params.delta_y) || 0;
    if (params.selector || params.ref) {
      const el = resolve(params);
      if (!dx && !dy) el.scrollIntoView({ block: "center", behavior: "instant" });
      else el.scrollBy({ left: dx, top: dy, behavior: "instant" });
    } else {
      window.scrollBy({ left: dx, top: dy, behavior: "instant" });
    }
    return { scroll_x: Math.round(window.scrollX), scroll_y: Math.round(window.scrollY) };
  };

  const KEY_ALIASES = {
    enter: "Enter", return: "Enter", tab: "Tab", escape: "Escape", esc: "Escape", backspace: "Backspace",
    delete: "Delete", space: " ", arrowup: "ArrowUp", arrowdown: "ArrowDown", arrowleft: "ArrowLeft",
    arrowright: "ArrowRight", up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight",
    home: "Home", end: "End", pageup: "PageUp", pagedown: "PageDown",
  };

  const parseChord = (token) => {
    const parts = token.split("+").filter(Boolean);
    const rawKey = parts.pop() || "";
    const modifiers = { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
    for (const part of parts.map((item) => item.toLowerCase())) {
      if (part === "mod") modifiers[isMac ? "metaKey" : "ctrlKey"] = true;
      else if (part === "ctrl" || part === "control") modifiers.ctrlKey = true;
      else if (part === "cmd" || part === "meta" || part === "command") modifiers.metaKey = true;
      else if (part === "alt" || part === "option") modifiers.altKey = true;
      else if (part === "shift") modifiers.shiftKey = true;
    }
    const key = KEY_ALIASES[rawKey.toLowerCase()] || (rawKey.length === 1 ? rawKey : rawKey);
    return { key, modifiers };
  };

  const tabbables = () => Array.from(document.querySelectorAll(
    "a[href],button,input,select,textarea,[tabindex]:not([tabindex='-1']),[contenteditable='true']",
  )).filter((el) => !el.disabled && hasArea(el));

  // 合成键盘事件不会触发浏览器默认行为，这里补齐模型最常依赖的几种默认动作。
  const applyDefault = (el, key, modifiers) => {
    const command = modifiers.metaKey || modifiers.ctrlKey;
    if (command && key.toLowerCase() === "a") {
      if (typeof el.select === "function") el.select();
      else document.execCommand("selectAll");
    } else if (key === "Enter" && el.tagName === "INPUT" && el.form) {
      el.form.requestSubmit();
    } else if (key === "Tab") {
      const items = tabbables();
      const index = items.indexOf(el);
      const next = items[(index + (modifiers.shiftKey ? -1 : 1) + items.length) % items.length];
      next?.focus();
    } else if (key === "Backspace" || key === "Delete") {
      if (el.isContentEditable) document.execCommand(key === "Backspace" ? "delete" : "forwardDelete");
      else if (typeof el.setRangeText === "function" && el.selectionStart !== null) {
        let start = el.selectionStart;
        let end = el.selectionEnd;
        if (start === end) {
          if (key === "Backspace") start = Math.max(0, start - 1);
          else end = Math.min(el.value.length, end + 1);
        }
        el.setRangeText("", start, end, "end");
        el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" }));
      }
    } else if (key.length === 1 && !command && !modifiers.altKey) {
      insertText(el, key);
    }
  };

  const sendKeys = (params) => {
    const sequence = String(params.keys ?? params.key ?? "").trim();
    if (!sequence) throw new Error("send_keys 需要 keys");
    const repeat = Math.max(1, Math.min(100, Number(params.repeat) || 1));
    if (params.selector || params.ref) resolve(params).focus();
    for (let round = 0; round < repeat; round += 1) {
      for (const token of sequence.split(/\s+/)) {
        const { key, modifiers } = parseChord(token);
        const el = document.activeElement || document.body;
        const init = { key, bubbles: true, cancelable: true, composed: true, ...modifiers };
        const proceed = el.dispatchEvent(new KeyboardEvent("keydown", init));
        if (proceed) applyDefault(el, key, modifiers);
        (document.activeElement || el).dispatchEvent(new KeyboardEvent("keyup", init));
      }
    }
    return { sent: sequence, repeat };
  };

  const keyType = (params) => {
    const text = String(params.text ?? "");
    if (params.selector || params.ref) resolve(params).focus();
    const el = document.activeElement;
    if (!el || el === document.body) throw new Error("没有获得焦点的输入元素；先 click 或传 selector");
    insertText(el, text);
    return { typed: text.length };
  };

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const waitFor = async (params) => {
    const deadline = Date.now() + Math.max(100, Number(params.timeout_ms) || 10000);
    const state = params.state || "visible";
    const text = String(params.text ?? "");
    const selector = String(params.selector ?? params.ref ?? "").trim();
    if (!selector && !text) throw new Error("wait_for 需要 selector 或 text");
    for (;;) {
      if (!selector) {
        if ((document.body?.innerText || "").includes(text)) return { matched: true };
      } else {
        let el = null;
        try { el = resolve(params); } catch { el = null; }
        const visible = Boolean(el && hasArea(el) && getComputedStyle(el).visibility !== "hidden");
        const textOK = !text || Boolean(el && el.innerText?.includes(text));
        const matched = { attached: Boolean(el), detached: !el, visible, hidden: !visible }[state];
        if (matched && textOK) return { matched: true, state };
      }
      if (Date.now() >= deadline) throw new Error("wait_for 超时: " + (selector || text) + " 未达到 " + state);
      await sleep(100);
    }
  };

  const pageContent = (params) => {
    const root = params.selector || params.ref ? resolve(params) : document.body || document.documentElement;
    const format = params.page_format === "html" ? "html" : "text";
    const full = format === "html" ? root.outerHTML : root.innerText;
    const limit = Math.max(1, Number(params.max_chars) || DEFAULT_CONTENT_CHARS);
    return { content: full.slice(0, limit), format, total_chars: full.length, truncated: full.length > limit };
  };

  const handlers = {
    snapshot,
    page_content: pageContent,
    wait_for: waitFor,
    click: (params) => click(params),
    mouse_click: (params) => click(params),
    double_click: (params) => click(params, 2),
    hover: (params) => { hover(targetOf(params)); return { hovered: true }; },
    mouse_move: (params) => { hover(targetOf(params)); return { hovered: true }; },
    fill,
    check: (params) => setChecked(params, true),
    uncheck: (params) => setChecked(params, false),
    select_option: selectOption,
    scroll,
    key_type: keyType,
    send_keys: sendKeys,
    press_key: sendKeys,
  };

  return {
    async run(action, params) {
      try {
        const handler = handlers[action];
        if (!handler) throw new Error("页面运行时不支持 " + action);
        const result = await handler(params || {});
        return { url: location.href, title: document.title, ...result };
      } catch (error) {
        return { error: String(error && error.message ? error.message : error) };
      }
    },
  };
})();
