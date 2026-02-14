(() => {
const EVENT_RECORDER_START = "TREEHACKS_EVENT_RECORDER_START";
const EVENT_RECORDER_STOP = "TREEHACKS_EVENT_RECORDER_STOP";
const MAX_EVENTS = 5000;
const DOM_SUMMARY_INTERVAL_MS = 5000;
const DOM_INTERACTIVE_DELTA_THRESHOLD = 10;
const TEXT_SNIPPET_MAX_LENGTH = 110;

if (!window.__treeHacksEventRecorderInstalled) {
  window.__treeHacksEventRecorderInstalled = true;
  const isTopFrame = window.top === window;

  const state = {
    active: false,
    startedAtMs: 0,
    events: [],
    sessionId: null,
    tabId: -1,
    eventSeq: 0,
    domSummaryTimer: null,
    lastKnownUrl: null,
    captureUrl: null,
    lastInteractionArea: "unknown",
    lastDomSignature: null,
    lastDomInteractiveCount: null,
    lastDomSummaryEmittedAtMs: 0,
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

  function normalizeWhitespace(value) {
    if (typeof value !== "string") return "";
    return value.replace(/\s+/g, " ").trim();
  }

  function sanitizeTextSnippet(value) {
    const base = normalizeWhitespace(value);
    if (!base) return null;

    const redacted = base
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[redacted_email]")
      .replace(/\b(?:api[_-]?key|token|secret|password)\s*[:=]\s*\S+/gi, "[redacted_secret]")
      .replace(/\b[A-Za-z0-9_-]{24,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[redacted_jwt]")
      .replace(/\b\d{13,19}\b/g, "[redacted_numeric]");

    return toShortText(redacted, TEXT_SNIPPET_MAX_LENGTH);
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

  function toPathname(urlValue) {
    if (typeof urlValue !== "string" || !urlValue.trim()) return null;
    try {
      const parsed = new URL(urlValue, window.location.href);
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    } catch {
      return null;
    }
  }

  function isUsableUrl(urlValue) {
    return typeof urlValue === "string" && /^https?:\/\/|^chrome-extension:\/\//i.test(urlValue.trim());
  }

  function resolveEventUrl() {
    const current = typeof window.location.href === "string" ? window.location.href : "";
    if (current && current !== "about:blank") return current;

    if (isUsableUrl(state.captureUrl)) return state.captureUrl;
    if (isUsableUrl(document.referrer)) return document.referrer;

    return current || null;
  }

  function getTextSnippet(element) {
    if (!(element instanceof Element) || isSensitiveField(element)) return null;

    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      return sanitizeTextSnippet(
        element.getAttribute("placeholder") ||
          element.getAttribute("aria-label") ||
          element.getAttribute("name") ||
          ""
      );
    }

    if (element instanceof HTMLSelectElement) {
      return sanitizeTextSnippet(
        element.getAttribute("aria-label") || element.getAttribute("name") || ""
      );
    }

    return sanitizeTextSnippet(element.textContent || "");
  }

  function getTargetFingerprint(element) {
    if (!(element instanceof Element)) return null;

    const tag = element.tagName.toLowerCase();
    const role = toShortText(element.getAttribute("role"), 80) || "";
    const testId =
      toShortText(element.getAttribute("data-testid"), 120) ||
      toShortText(element.getAttribute("data-test"), 120) ||
      "";
    const nameAttr = toShortText(element.getAttribute("name"), 120) || "";
    const inputType = element instanceof HTMLInputElement ? toShortText(element.type, 40) || "" : "";
    const hrefPath = element instanceof HTMLAnchorElement ? toPathname(element.href) || "" : "";
    const descriptor = [tag, role, testId, nameAttr, inputType, hrefPath]
      .filter(Boolean)
      .join("|");

    if (!descriptor) return null;
    return simpleHash(descriptor);
  }

  function isSensitiveField(element) {
    if (!(element instanceof Element)) return false;

    if (element instanceof HTMLInputElement) {
      const t = element.type.toLowerCase();
      return t === "password" || t === "email" || t === "tel" || t === "number";
    }

    return false;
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

  function resolveAreaWithSource(targetElement) {
    if (targetElement instanceof Element) {
      const area = getArea(targetElement);
      if (area !== "unknown") {
        state.lastInteractionArea = area;
      }

      if (area !== "unknown") {
        return { area, areaSource: "target" };
      }
    }

    if (state.lastInteractionArea && state.lastInteractionArea !== "unknown") {
      return { area: state.lastInteractionArea, areaSource: "last_interaction" };
    }

    return { area: "unknown", areaSource: "fallback" };
  }

  function pushEvent(type, target, details) {
    if (!state.active) return;

    const element = getTargetElement(target);
    const areaResolution = resolveAreaWithSource(element);
    const timestamp = new Date();
    const elapsedMs =
      state.startedAtMs > 0 && Number.isFinite(state.startedAtMs)
        ? Math.max(0, timestamp.getTime() - state.startedAtMs)
        : 0;

    const mergedDetails =
      details && typeof details === "object"
        ? {
            ...details,
            areaSource: areaResolution.areaSource,
          }
        : { areaSource: areaResolution.areaSource };

    state.events.push({
      eventId: `${state.sessionId || "session"}:${state.tabId}:${timestamp.getTime()}:${state.eventSeq++}`,
      sessionId: state.sessionId || "session",
      type,
      timestamp: timestamp.toISOString(),
      elapsedMs,
      tabId: state.tabId,
      area: areaResolution.area,
      target: getTargetDescriptor(element),
      selector: getSelector(element),
      label: getElementLabel(element),
      url: resolveEventUrl(),
      pageTitle: toShortText(document.title, 240),
      details: sanitizeDetails(mergedDetails),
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

  function maybeEmitDomSummary(reasonHint = "heartbeat") {
    if (!state.active) return;

    const summary = buildDomSummary();
    const now = Date.now();
    const interactiveDelta =
      typeof state.lastDomInteractiveCount === "number"
        ? Math.abs(summary.interactiveCount - state.lastDomInteractiveCount)
        : null;
    const signatureChanged =
      typeof state.lastDomSignature === "string" && state.lastDomSignature
        ? state.lastDomSignature !== summary.domSignature
        : true;
    const heartbeatDue =
      state.lastDomSummaryEmittedAtMs <= 0 ||
      now - state.lastDomSummaryEmittedAtMs >= DOM_SUMMARY_INTERVAL_MS;

    let changeReason = null;
    if (signatureChanged) {
      changeReason = "signature_change";
    } else if (interactiveDelta !== null && interactiveDelta >= DOM_INTERACTIVE_DELTA_THRESHOLD) {
      changeReason = "interactive_delta";
    } else if (reasonHint === "post_interaction" && interactiveDelta !== null && interactiveDelta > 0) {
      changeReason = "post_interaction";
    } else if (heartbeatDue) {
      changeReason = "heartbeat";
    }

    if (!changeReason) return;

    pushEvent("page.dom_summary", null, {
      ...summary,
      changeReason,
    });

    state.lastDomSignature = summary.domSignature;
    state.lastDomInteractiveCount = summary.interactiveCount;
    state.lastDomSummaryEmittedAtMs = now;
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
    const inputType =
      element instanceof HTMLInputElement ? toShortText(element.type, 40) : null;
    const testId =
      element instanceof Element
        ? toShortText(
            element.getAttribute("data-testid") || element.getAttribute("data-test"),
            120
          )
        : null;
    const nameAttr =
      element instanceof Element ? toShortText(element.getAttribute("name"), 120) : null;
    const hrefPath =
      element instanceof HTMLAnchorElement ? toPathname(element.href) : null;
    const textSnippet = getTextSnippet(element);
    const isContentEditable =
      element instanceof Element ? element.isContentEditable : false;
    const targetFingerprint = getTargetFingerprint(element);

    const ariaLabel =
      element instanceof Element ? sanitizeTextSnippet(element.getAttribute("aria-label") || "") : null;

    pushEvent("ui.click", element, {
      button: typeof event.button === "number" ? event.button : null,
      x: typeof event.clientX === "number" ? event.clientX : null,
      y: typeof event.clientY === "number" ? event.clientY : null,
      role,
      isButton: tag === "button" || role === "button",
      isLink: tag === "a" || role === "link",
      tagName: tag || null,
      inputType,
      testId,
      nameAttr,
      hasAriaLabel: Boolean(ariaLabel),
      ariaLabel,
      hrefPath,
      textSnippet,
      isContentEditable,
      targetFingerprint,
    });

    maybeEmitDomSummary("post_interaction");
  }

  function onSubmit(event) {
    const element = getTargetElement(event.target);
    pushEvent("ui.submit", element, {
      method: element instanceof HTMLFormElement ? toShortText(element.method, 24) : null,
    });
    maybeEmitDomSummary("post_interaction");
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
    maybeEmitDomSummary("post_interaction");
  }

  function onInput(event) {
    const element = getTargetElement(event.target);
    const sensitive = isSensitiveField(element);
    let valueLength = null;
    let textValue = null;

    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      valueLength = element.value.length;
      if (!sensitive) {
        textValue = sanitizeTextSnippet(element.value);
      }
    } else if (element instanceof HTMLSelectElement) {
      valueLength = element.value.length;
    }

    pushEvent("ui.input", element, {
      sensitive,
      valueLength,
      textValue,
      inputType: toShortText(event.inputType || "", 80),
    });
    maybeEmitDomSummary("post_interaction");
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

  function onCopy(event) {
    const element = getTargetElement(event.target);
    let copiedText = null;

    if (event.clipboardData) {
      copiedText = sanitizeTextSnippet(event.clipboardData.getData("text/plain") || "");
    }
    if (!copiedText) {
      const selection = window.getSelection();
      if (selection) {
        copiedText = sanitizeTextSnippet(selection.toString());
      }
    }

    pushEvent("ui.copy", element, {
      copiedText,
    });
  }

  function onPaste(event) {
    const element = getTargetElement(event.target);
    let pastedText = null;

    if (event.clipboardData) {
      pastedText = sanitizeTextSnippet(event.clipboardData.getData("text/plain") || "");
    }

    pushEvent("ui.paste", element, {
      pastedText,
    });
    maybeEmitDomSummary("post_interaction");
  }

  function onHistoryNavigation() {
    const fromUrl = state.lastKnownUrl || window.location.href;
    const toUrl = window.location.href;
    if (fromUrl === toUrl) return;
    emitNavigation("history", fromUrl, toUrl);
    maybeEmitDomSummary("post_interaction");
  }

  function onHashChange() {
    const fromUrl = state.lastKnownUrl || window.location.href;
    const toUrl = window.location.href;
    emitNavigation("hashchange", fromUrl, toUrl);
    maybeEmitDomSummary("post_interaction");
  }

  function startDomSummaryTimer() {
    if (state.domSummaryTimer) return;
    state.domSummaryTimer = window.setInterval(() => {
      if (!state.active) return;
      maybeEmitDomSummary("heartbeat");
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
    document.addEventListener("copy", onCopy, true);
    document.addEventListener("paste", onPaste, true);

    if (isTopFrame) {
      window.addEventListener("popstate", onHistoryNavigation, true);
      window.addEventListener("hashchange", onHashChange, true);
      document.addEventListener("visibilitychange", emitVisibility, true);
    }
  }

  function detachListeners() {
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("input", onInput, true);
    document.removeEventListener("change", onChange, true);
    document.removeEventListener("submit", onSubmit, true);
    document.removeEventListener("copy", onCopy, true);
    document.removeEventListener("paste", onPaste, true);

    if (isTopFrame) {
      window.removeEventListener("popstate", onHistoryNavigation, true);
      window.removeEventListener("hashchange", onHashChange, true);
      document.removeEventListener("visibilitychange", emitVisibility, true);
    }
  }

  function setActive(active, startedAt, sessionId, tabId, captureUrl) {
    if (active && state.active && state.sessionId && state.sessionId === sessionId) {
      return;
    }

    const wasActive = state.active;
    state.active = active;

    if (active) {
      state.events = [];
      state.sessionId = typeof sessionId === "string" && sessionId ? sessionId : `session-${Date.now()}`;
      state.tabId = Number.isFinite(tabId) ? Math.trunc(tabId) : -1;
      state.captureUrl = isUsableUrl(captureUrl) ? captureUrl : null;
      state.eventSeq = 0;
      state.startedAtMs = Number.isFinite(Date.parse(startedAt || ""))
        ? Date.parse(startedAt)
        : Date.now();
      state.lastKnownUrl = window.location.href;
      state.lastInteractionArea = "unknown";
      state.lastDomSignature = null;
      state.lastDomInteractiveCount = null;
      state.lastDomSummaryEmittedAtMs = 0;

      if (!wasActive) {
        attachListeners();
      }

      if (isTopFrame) {
        patchHistory();
        startDomSummaryTimer();
        emitNavigation("load", null, state.lastKnownUrl);
        maybeEmitDomSummary("heartbeat");
      }
      return;
    }

    if (isTopFrame) {
      stopDomSummaryTimer();
      restoreHistory();
    }
    detachListeners();

    state.sessionId = null;
    state.tabId = -1;
    state.captureUrl = null;
    state.lastKnownUrl = null;
    state.lastInteractionArea = "unknown";
    state.lastDomSignature = null;
    state.lastDomInteractiveCount = null;
    state.lastDomSummaryEmittedAtMs = 0;
  }

  function startCapture(startedAt, sessionId, tabId, captureUrl) {
    setActive(true, startedAt, sessionId, tabId, captureUrl);
    return { ok: true };
  }

  function stopCapture(sessionId) {
    if (typeof sessionId === "string" && state.sessionId && sessionId !== state.sessionId) {
      return { ok: true, events: [] };
    }

    const events = Array.isArray(state.events) ? state.events.slice() : [];
    setActive(false);
    return { ok: true, events };
  }

  window.__treeHacksEventRecorderControl = {
    start: startCapture,
    stop: stopCapture,
  };

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== "object") return;

    if (message.type === EVENT_RECORDER_START) {
      sendResponse(
        startCapture(
          typeof message.startedAt === "string" ? message.startedAt : "",
          typeof message.sessionId === "string" ? message.sessionId : null,
          typeof message.tabId === "number" ? message.tabId : -1,
          typeof message.captureUrl === "string" ? message.captureUrl : null
        )
      );
      return;
    }

    if (message.type === EVENT_RECORDER_STOP) {
      sendResponse(stopCapture(typeof message.sessionId === "string" ? message.sessionId : ""));
      return;
    }
  });
}
})();
