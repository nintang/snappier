const EVENT_RECORDER_START = "TREEHACKS_EVENT_RECORDER_START";
const EVENT_RECORDER_STOP = "TREEHACKS_EVENT_RECORDER_STOP";
const MAX_EVENTS = 5000;
const DOM_SUMMARY_INTERVAL_MS = 2000;

if (!window.__treeHacksEventRecorderInstalled) {
  window.__treeHacksEventRecorderInstalled = true;

  const state = {
    active: false,
    startedAtMs: 0,
    events: [],
    sessionId: null,
    tabId: -1,
    eventSeq: 0,
    domSummaryTimer: null,
    lastKnownUrl: null,
    originalPushState: null,
    originalReplaceState: null,
  };

  function toShortText(value, maxLength = 160) {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    return trimmed.slice(0, maxLength);
  }

  function toPrimitive(value) {
    if (typeof value === "string") return value.slice(0, 240);
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "boolean" || value === null) return value;
    return null;
  }

  function sanitizeDetails(details) {
    const safe = {};
    if (!details || typeof details !== "object") return safe;

    for (const [key, value] of Object.entries(details)) {
      if (Object.keys(safe).length >= 30) break;
      safe[key] = toPrimitive(value);
    }

    return safe;
  }

  function simpleHash(input) {
    let hash = 2166136261;
    for (let i = 0; i < input.length; i += 1) {
      hash ^= input.charCodeAt(i);
      hash += (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24);
    }
    return (hash >>> 0).toString(16);
  }

  function getTargetElement(input) {
    if (!(input instanceof Element)) return null;
    return (
      input.closest("button, a, input, textarea, select, [role='button'], [onclick], form") ||
      input
    );
  }

  function getArea(element) {
    if (!(element instanceof Element)) return "unknown";

    for (let current = element; current instanceof Element; current = current.parentElement) {
      if (current.matches("header, [role='banner']")) return "header";
      if (
        current.matches(
          "aside, [role='complementary'], [aria-label*='sidebar' i], [id*='sidebar' i], [class*='sidebar' i]"
        )
      ) {
        return "sidebar";
      }
      if (current.matches("nav, [role='navigation']")) return "navigation";
      if (current.matches("main, [role='main']")) return "main";
      if (current.matches("footer, [role='contentinfo']")) return "footer";
      if (current.matches("form")) return "form";
    }

    return "content";
  }

  function getElementLabel(element) {
    if (!(element instanceof Element)) return null;

    const ariaLabel = toShortText(element.getAttribute("aria-label"), 180);
    if (ariaLabel) return ariaLabel;

    const name = toShortText(element.getAttribute("name"), 140);
    if (name) return name;

    const testId = toShortText(element.getAttribute("data-testid"), 140);
    if (testId) return testId;

    if (
      element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement ||
      element instanceof HTMLSelectElement
    ) {
      const placeholder = toShortText(element.getAttribute("placeholder"), 180);
      if (placeholder) return placeholder;
    }

    const text = toShortText(element.textContent || "", 180);
    if (text) return text;

    return element.tagName.toLowerCase();
  }

  function getTargetDescriptor(element) {
    if (!(element instanceof Element)) return null;
    const tag = element.tagName.toLowerCase();
    const idPart = element.id ? `#${element.id}` : "";
    const classPart =
      element.classList.length > 0
        ? `.${Array.from(element.classList).slice(0, 2).join(".")}`
        : "";
    return `${tag}${idPart}${classPart}`;
  }

  function getSelector(element) {
    if (!(element instanceof Element)) return null;

    const segments = [];
    for (
      let current = element;
      current instanceof Element && segments.length < 6;
      current = current.parentElement
    ) {
      let segment = current.tagName.toLowerCase();

      if (current.id) {
        segment += `#${current.id}`;
        segments.unshift(segment);
        break;
      }

      if (current.classList.length > 0) {
        segment += `.${Array.from(current.classList).slice(0, 2).join(".")}`;
      } else if (current.parentElement) {
        const siblings = Array.from(current.parentElement.children).filter(
          (child) => child.tagName === current.tagName
        );
        if (siblings.length > 1) {
          const index = siblings.indexOf(current) + 1;
          segment += `:nth-of-type(${index})`;
        }
      }

      segments.unshift(segment);
    }

    return segments.join(" > ");
  }

  function isSensitiveField(element) {
    if (!(element instanceof Element)) return false;

    if (element instanceof HTMLInputElement) {
      const t = element.type.toLowerCase();
      return t === "password" || t === "email" || t === "tel" || t === "number";
    }

    return element instanceof HTMLTextAreaElement;
  }

  function classifyKey(event) {
    if (typeof event.key !== "string") return "unknown";

    const key = event.key;
    if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) return "char";

    const controlKeys = new Set([
      "Enter",
      "Tab",
      "Escape",
      "Backspace",
      "Delete",
      "Shift",
      "Control",
      "Alt",
      "Meta",
    ]);
    if (controlKeys.has(key)) return "control";

    const navKeys = new Set([
      "ArrowUp",
      "ArrowDown",
      "ArrowLeft",
      "ArrowRight",
      "Home",
      "End",
      "PageUp",
      "PageDown",
    ]);
    if (navKeys.has(key)) return "nav";

    return "unknown";
  }

  function buildDomSummary() {
    const interactiveCount = document.querySelectorAll(
      "button, a[href], input, textarea, select, [role='button'], [tabindex], [contenteditable='true']"
    ).length;
    const formCount = document.querySelectorAll("form").length;
    const headingCount = document.querySelectorAll("h1, h2, h3, h4, h5, h6").length;
    const buttonCount = document.querySelectorAll("button, [role='button']").length;
    const linkCount = document.querySelectorAll("a[href]").length;

    const signatureSeed = JSON.stringify({
      interactiveCount,
      formCount,
      headingCount,
      buttonCount,
      linkCount,
      path: window.location.pathname,
      title: document.title,
    });

    return {
      interactiveCount,
      formCount,
      headingCount,
      buttonCount,
      linkCount,
      domSignature: simpleHash(signatureSeed),
    };
  }

  function pushEvent(type, target, details) {
    if (!state.active) return;

    const element = getTargetElement(target);
    const timestamp = new Date();
    const elapsedMs =
      state.startedAtMs > 0 && Number.isFinite(state.startedAtMs)
        ? Math.max(0, timestamp.getTime() - state.startedAtMs)
        : 0;

    state.events.push({
      eventId: `${state.sessionId || "session"}:${state.tabId}:${timestamp.getTime()}:${state.eventSeq++}`,
      sessionId: state.sessionId || "session",
      type,
      timestamp: timestamp.toISOString(),
      elapsedMs,
      tabId: state.tabId,
      area: getArea(element),
      target: getTargetDescriptor(element),
      selector: getSelector(element),
      label: getElementLabel(element),
      url: window.location.href,
      pageTitle: toShortText(document.title, 240),
      details: sanitizeDetails(details),
    });

    if (state.events.length > MAX_EVENTS) {
      state.events.splice(0, state.events.length - MAX_EVENTS);
    }
  }

  function emitNavigation(trigger, fromUrl, toUrl) {
    if (!state.active) return;
    pushEvent("page.navigation", null, {
      fromUrl: fromUrl || null,
      toUrl: toUrl || null,
      trigger,
    });
    state.lastKnownUrl = toUrl || window.location.href;
  }

  function emitDomSummary() {
    pushEvent("page.dom_summary", document.body || document.documentElement, buildDomSummary());
  }

  function emitVisibility() {
    pushEvent("page.visibility", null, {
      visibility: document.visibilityState === "hidden" ? "hidden" : "visible",
    });
  }

  function onClick(event) {
    const element = getTargetElement(event.target);
    const role =
      element instanceof Element ? toShortText(element.getAttribute("role"), 80) : null;
    const tag = element instanceof Element ? element.tagName.toLowerCase() : "";

    pushEvent("ui.click", element, {
      button: typeof event.button === "number" ? event.button : null,
      x: typeof event.clientX === "number" ? event.clientX : null,
      y: typeof event.clientY === "number" ? event.clientY : null,
      role,
      isButton: tag === "button" || role === "button",
      isLink: tag === "a" || role === "link",
    });
  }

  function onSubmit(event) {
    const element = getTargetElement(event.target);
    pushEvent("ui.submit", element, {
      method: element instanceof HTMLFormElement ? toShortText(element.method, 24) : null,
    });
  }

  function onChange(event) {
    const element = getTargetElement(event.target);
    const sensitive = isSensitiveField(element);
    let valueLength = null;

    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      valueLength = element.value.length;
    } else if (element instanceof HTMLSelectElement) {
      valueLength = element.value.length;
    }

    pushEvent("ui.change", element, {
      sensitive,
      valueLength,
    });
  }

  function onInput(event) {
    const element = getTargetElement(event.target);
    const sensitive = isSensitiveField(element);
    let valueLength = null;

    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      valueLength = element.value.length;
    } else if (element instanceof HTMLSelectElement) {
      valueLength = element.value.length;
    }

    pushEvent("ui.input", element, {
      sensitive,
      valueLength,
      inputType: toShortText(event.inputType || "", 80),
    });
  }

  function onKeyDown(event) {
    const element = getTargetElement(event.target);
    const sensitive = isSensitiveField(element);

    pushEvent("ui.keydown", element, {
      code: toShortText(event.code || "", 40),
      keyClass: classifyKey(event),
      ctrlKey: Boolean(event.ctrlKey),
      shiftKey: Boolean(event.shiftKey),
      altKey: Boolean(event.altKey),
      metaKey: Boolean(event.metaKey),
      sensitive,
    });
  }

  function onHistoryNavigation() {
    const fromUrl = state.lastKnownUrl || window.location.href;
    const toUrl = window.location.href;
    if (fromUrl === toUrl) return;
    emitNavigation("history", fromUrl, toUrl);
    emitDomSummary();
  }

  function onHashChange() {
    const fromUrl = state.lastKnownUrl || window.location.href;
    const toUrl = window.location.href;
    emitNavigation("hashchange", fromUrl, toUrl);
    emitDomSummary();
  }

  function startDomSummaryTimer() {
    if (state.domSummaryTimer) return;
    state.domSummaryTimer = window.setInterval(() => {
      if (!state.active) return;
      emitDomSummary();
    }, DOM_SUMMARY_INTERVAL_MS);
  }

  function stopDomSummaryTimer() {
    if (!state.domSummaryTimer) return;
    window.clearInterval(state.domSummaryTimer);
    state.domSummaryTimer = null;
  }

  function patchHistory() {
    if (state.originalPushState || state.originalReplaceState) return;

    state.originalPushState = history.pushState;
    state.originalReplaceState = history.replaceState;

    history.pushState = function patchedPushState(...args) {
      const result = state.originalPushState.apply(this, args);
      onHistoryNavigation();
      return result;
    };

    history.replaceState = function patchedReplaceState(...args) {
      const result = state.originalReplaceState.apply(this, args);
      onHistoryNavigation();
      return result;
    };
  }

  function restoreHistory() {
    if (state.originalPushState) {
      history.pushState = state.originalPushState;
      state.originalPushState = null;
    }
    if (state.originalReplaceState) {
      history.replaceState = state.originalReplaceState;
      state.originalReplaceState = null;
    }
  }

  function attachListeners() {
    document.addEventListener("click", onClick, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("input", onInput, true);
    document.addEventListener("change", onChange, true);
    document.addEventListener("submit", onSubmit, true);

    window.addEventListener("popstate", onHistoryNavigation, true);
    window.addEventListener("hashchange", onHashChange, true);
    document.addEventListener("visibilitychange", emitVisibility, true);
  }

  function detachListeners() {
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("input", onInput, true);
    document.removeEventListener("change", onChange, true);
    document.removeEventListener("submit", onSubmit, true);

    window.removeEventListener("popstate", onHistoryNavigation, true);
    window.removeEventListener("hashchange", onHashChange, true);
    document.removeEventListener("visibilitychange", emitVisibility, true);
  }

  function setActive(active, startedAt, sessionId, tabId) {
    if (active && state.active && state.sessionId && state.sessionId === sessionId) {
      return;
    }

    const wasActive = state.active;
    state.active = active;

    if (active) {
      state.events = [];
      state.sessionId = typeof sessionId === "string" && sessionId ? sessionId : `session-${Date.now()}`;
      state.tabId = Number.isFinite(tabId) ? Math.trunc(tabId) : -1;
      state.eventSeq = 0;
      state.startedAtMs = Number.isFinite(Date.parse(startedAt || ""))
        ? Date.parse(startedAt)
        : Date.now();
      state.lastKnownUrl = window.location.href;

      if (!wasActive) {
        attachListeners();
      }

      patchHistory();
      startDomSummaryTimer();
      emitNavigation("load", null, state.lastKnownUrl);
      emitDomSummary();
      return;
    }

    stopDomSummaryTimer();
    restoreHistory();
    detachListeners();

    state.sessionId = null;
    state.tabId = -1;
    state.lastKnownUrl = null;
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== "object") return;

    if (message.type === EVENT_RECORDER_START) {
      setActive(
        true,
        typeof message.startedAt === "string" ? message.startedAt : "",
        typeof message.sessionId === "string" ? message.sessionId : null,
        typeof message.tabId === "number" ? message.tabId : -1
      );
      sendResponse({ ok: true });
      return;
    }

    if (message.type === EVENT_RECORDER_STOP) {
      if (
        typeof message.sessionId === "string" &&
        state.sessionId &&
        message.sessionId !== state.sessionId
      ) {
        sendResponse({ ok: true, events: [] });
        return;
      }

      setActive(false);
      sendResponse({ ok: true, events: state.events });
      return;
    }
  });
}
