import Browserbase from "@browserbasehq/sdk";
import { chromium, type BrowserContext, type Page } from "playwright-core";

import type { DeterministicPlan, DeterministicStep } from "@/lib/deterministic-plan";
import {
  appendRunLog,
  markRemainingStepsSkipped,
  markRunCompleted,
  markRunStarted,
  markRunStepStatus,
  readWorkflowStorageState,
  saveWorkflowStorageState,
  setRunSession,
} from "@/lib/run-store";

type RunDeterministicParams = {
  runId: string;
  processId: string;
  plan: DeterministicPlan;
};

function toErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  return typeof error === "string" ? error : "Unknown deterministic runner error";
}

function stepTimeoutMs() {
  const raw = Number(process.env.DETERMINISTIC_STEP_TIMEOUT_MS || "");
  if (Number.isFinite(raw) && raw > 0) return Math.max(1000, Math.trunc(raw));
  return 15000;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function applyStorageState(context: BrowserContext, state: unknown) {
  if (!isRecord(state)) return;
  const cookies: Array<Parameters<BrowserContext["addCookies"]>[0][number]> = [];
  if (Array.isArray(state.cookies)) {
    for (const entry of state.cookies) {
      if (!isRecord(entry)) continue;
      const name = typeof entry.name === "string" ? entry.name : "";
      const value = typeof entry.value === "string" ? entry.value : "";
      if (!name || !value) continue;

      const cookie: Parameters<BrowserContext["addCookies"]>[0][number] = { name, value };

      if (typeof entry.url === "string" && entry.url.trim()) cookie.url = entry.url.trim();
      if (typeof entry.domain === "string" && entry.domain.trim()) cookie.domain = entry.domain.trim();
      if (typeof entry.path === "string" && entry.path.trim()) cookie.path = entry.path.trim();
      if (typeof entry.expires === "number" && Number.isFinite(entry.expires)) {
        cookie.expires = entry.expires;
      }
      if (typeof entry.httpOnly === "boolean") cookie.httpOnly = entry.httpOnly;
      if (typeof entry.secure === "boolean") cookie.secure = entry.secure;
      if (
        entry.sameSite === "Strict" ||
        entry.sameSite === "Lax" ||
        entry.sameSite === "None"
      ) {
        cookie.sameSite = entry.sameSite;
      }
      if (typeof entry.partitionKey === "string" && entry.partitionKey.trim()) {
        cookie.partitionKey = entry.partitionKey.trim();
      }

      cookies.push(cookie);
    }
  }

  if (cookies.length > 0) {
    await context.addCookies(cookies);
  }

  const origins = Array.isArray(state.origins)
    ? state.origins.filter((origin) => isRecord(origin))
    : [];

  for (const originState of origins) {
    const origin = typeof originState.origin === "string" ? originState.origin : null;
    if (!origin) continue;

    const localStorageEntries = Array.isArray(originState.localStorage)
      ? originState.localStorage
          .filter((entry) => isRecord(entry) && typeof entry.name === "string")
          .map((entry) => ({
            name: String(entry.name),
            value: typeof entry.value === "string" ? entry.value : "",
          }))
      : [];

    if (localStorageEntries.length === 0) continue;

    const page = await context.newPage();
    try {
      await page.goto(origin, { waitUntil: "domcontentloaded", timeout: 20000 });
      await page.evaluate((items: Array<{ name: string; value: string }>) => {
        for (const item of items) {
          window.localStorage.setItem(item.name, item.value);
        }
      }, localStorageEntries);
    } catch {
      // Best effort only; continue with available session material.
    } finally {
      await page.close().catch(() => undefined);
    }
  }
}

function getStepSelector(step: DeterministicStep): string | null {
  if (
    step.type === "click" ||
    step.type === "fill" ||
    step.type === "submit" ||
    step.type === "press"
  ) {
    return step.selector || null;
  }
  return null;
}

export async function runDeterministicReplay(params: RunDeterministicParams): Promise<void> {
  const { runId, processId, plan } = params;
  const apiKey = process.env.BROWSERBASE_API_KEY;
  const projectId = process.env.BROWSERBASE_PROJECT_ID || process.env.BB_PROJECT_ID;
  const timeout = stepTimeoutMs();

  if (!apiKey || !projectId) {
    const missing = [
      !apiKey ? "BROWSERBASE_API_KEY" : null,
      !projectId ? "BROWSERBASE_PROJECT_ID" : null,
    ]
      .filter(Boolean)
      .join(", ");
    throw new Error(`Missing required Browserbase env vars: ${missing}`);
  }

  if (plan.unavailableReason) {
    throw new Error(
      `Deterministic plan unavailable for this recording: ${plan.unavailableReason} Please re-record.`
    );
  }

  const client = new Browserbase({ apiKey });
  const session = await client.sessions.create({
    projectId,
    keepAlive: true,
  });

  let sessionUrl: string | null = null;
  try {
    const live = await client.sessions.debug(session.id);
    sessionUrl = live.debuggerUrl || live.debuggerFullscreenUrl || null;
  } catch {
    sessionUrl = null;
  }

  await setRunSession(runId, { sessionId: session.id, sessionUrl });
  await markRunStarted(runId, { sessionId: session.id, sessionUrl });
  await appendRunLog(runId, `Deterministic replay started in Browserbase session ${session.id}.`);

  let browser: Awaited<ReturnType<typeof chromium.connectOverCDP>> | null = null;
  let context: BrowserContext | null = null;
  const pagesByTabId = new Map<number, Page>();
  let activeTabId: number | null = null;

  const ensurePage = async (tabId: number, initialUrl?: string | null): Promise<Page> => {
    const existing = pagesByTabId.get(tabId);
    if (existing) return existing;

    let page: Page | null = null;
    if (context) {
      const openPages = context.pages();
      const unassigned = openPages.find((candidate) => ![...pagesByTabId.values()].includes(candidate));
      page = unassigned || (await context.newPage());
    }
    if (!page) {
      throw new Error(`Unable to allocate page for tab ${tabId}.`);
    }

    pagesByTabId.set(tabId, page);

    if (initialUrl && page.url() === "about:blank") {
      await page.goto(initialUrl, { waitUntil: "domcontentloaded", timeout });
    }

    return page;
  };

  const runStep = async (step: DeterministicStep) => {
    const selector = getStepSelector(step);
    await markRunStepStatus(runId, step.stepId, "running");
    await appendRunLog(runId, `Running step ${step.stepId}: ${step.type}`);

    try {
      if (step.type === "tab.ensure") {
        await ensurePage(step.tabId, step.initialUrl || null);
        if (activeTabId === null) activeTabId = step.tabId;
      } else if (step.type === "tab.activate") {
        await ensurePage(step.tabId);
        activeTabId = step.tabId;
      } else if (step.type === "goto") {
        const page = await ensurePage(step.tabId);
        activeTabId = step.tabId;
        await page.goto(step.url, { waitUntil: "domcontentloaded", timeout });
      } else if (step.type === "click") {
        const page = await ensurePage(step.tabId);
        activeTabId = step.tabId;
        if (step.opensTabId !== null && step.opensTabId !== undefined) {
          const popupPromise = context?.waitForEvent("page", { timeout });
          await page.click(step.selector, { timeout });
          if (popupPromise) {
            const popup = await popupPromise;
            pagesByTabId.set(step.opensTabId, popup);
            activeTabId = step.opensTabId;
          }
        } else {
          await page.click(step.selector, { timeout });
        }
      } else if (step.type === "fill") {
        const page = await ensurePage(step.tabId);
        activeTabId = step.tabId;
        await page.fill(step.selector, step.value, { timeout });
      } else if (step.type === "press") {
        const page = await ensurePage(step.tabId);
        activeTabId = step.tabId;
        if (selector) {
          await page.locator(selector).press(step.key, { timeout });
        } else {
          await page.keyboard.press(step.key);
        }
      } else if (step.type === "submit") {
        const page = await ensurePage(step.tabId);
        activeTabId = step.tabId;
        if (selector) {
          await page.locator(selector).evaluate((node) => {
            if (node instanceof HTMLFormElement) {
              if (typeof node.requestSubmit === "function") node.requestSubmit();
              else node.submit();
              return;
            }
            const form = node instanceof Element ? node.closest("form") : null;
            if (form instanceof HTMLFormElement) {
              if (typeof form.requestSubmit === "function") form.requestSubmit();
              else form.submit();
            }
          });
        } else {
          await page.keyboard.press("Enter");
        }
      }

      await markRunStepStatus(runId, step.stepId, "succeeded");
    } catch (error) {
      const message = toErrorMessage(error);
      await markRunStepStatus(runId, step.stepId, "failed", { error: message });
      await markRemainingStepsSkipped(runId, step.stepId);
      throw error;
    }
  };

  try {
    browser = await chromium.connectOverCDP(session.connectUrl);
    context = browser.contexts()[0] ?? (await browser.newContext());

    const storedState = await readWorkflowStorageState(processId);
    if (storedState) {
      await applyStorageState(context, storedState);
      await appendRunLog(runId, "Applied persisted workflow storageState.");
    }

    for (const step of plan.steps) {
      await runStep(step);
    }

    const storageState = await context.storageState();
    await saveWorkflowStorageState(processId, storageState);
    await appendRunLog(runId, "Saved workflow storageState from deterministic run.");
    await markRunCompleted(runId, "succeeded");
    await appendRunLog(runId, "Deterministic replay completed successfully.");
  } catch (error) {
    const message = toErrorMessage(error);
    await appendRunLog(runId, `Deterministic replay failed: ${message}`);
    await markRunCompleted(runId, "failed", { errorSummary: message });
    throw error;
  } finally {
    if (browser) {
      await browser.close().catch(() => undefined);
    }
  }
}
