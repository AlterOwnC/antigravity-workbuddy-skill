// Zero-dependency CDP client for WorkBuddy AI (intl) & WorkBuddy (cn)
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
export const CONFIG_PATH = path.join(ROOT_DIR, "config.local.json");

export const PROFILES = {
  intl: {
    id: "intl",
    label: "WorkBuddy AI (国际服)",
    processName: "WorkBuddyAI",
    defaultExe: "E:\\PWorkBuddyAI\\WorkBuddyAI.exe",
    cdpPort: 9222,
  },
  cn: {
    id: "cn",
    label: "WorkBuddy (国服)",
    processName: "WorkBuddy",
    defaultExe: "E:\\WorkBuddy\\WorkBuddy.exe",
    cdpPort: 9223,
  },
};

export function loadLocalConfig() {
  if (!existsSync(CONFIG_PATH)) return null;
  try {
    return JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
  } catch {
    return null;
  }
}

export function saveLocalConfig(cfg) {
  writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + "\n", "utf8");
}

export function resolveTarget(targetOverride) {
  const cfg = loadLocalConfig();
  const profileKey = targetOverride || cfg?.target || "intl";
  const profile = PROFILES[profileKey] || PROFILES.intl;
  const port =
    Number(process.env.WORKBUDDY_CDP_PORT) ||
    (cfg?.target === profile.id && cfg?.cdpPort ? Number(cfg.cdpPort) : profile.cdpPort);
  const cdpUrl = process.env.WORKBUDDY_CDP_URL || `http://127.0.0.1:${port}`;
  const exePath =
    process.env.WORKBUDDY_EXE_PATH ||
    (cfg?.target === profile.id && cfg?.exePath ? cfg.exePath : profile.defaultExe);

  return {
    ...profile,
    cdpPort: port,
    cdpUrl,
    exePath,
    configured: !!cfg,
  };
}

async function getWorkBuddyTarget(cdpUrl) {
  const res = await fetch(`${cdpUrl}/json/list`);
  if (!res.ok) {
    throw new Error(`CDP HTTP ${res.status} from ${cdpUrl}`);
  }
  const targets = await res.json();
  const page =
    targets.find((t) => t.type === "page" && t.title?.includes("WorkBuddy")) ||
    targets.find((t) => t.type === "page");
  if (!page?.webSocketDebuggerUrl) {
    throw new Error(`No WorkBuddy page target found on ${cdpUrl}`);
  }
  return page;
}

class CdpSession {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("CDP WebSocket connect timeout")), 5000);
      this.ws.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
      this.ws.onerror = (err) => {
        clearTimeout(timer);
        reject(new Error(err?.message || "CDP WebSocket error"));
      };
    });

    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    };
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP call timeout: ${method}`));
      }, 15000);
      this.pending.set(id, {
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res?.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.text ||
          res.exceptionDetails.exception?.description ||
          "CDP eval exception"
      );
    }
    return res?.result?.value;
  }

  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

export async function isCdpAvailable(cdpUrl) {
  try {
    await getWorkBuddyTarget(cdpUrl);
    return true;
  } catch {
    return false;
  }
}

export async function sendPromptViaCdp(prompt, cdpUrl) {
  const target = await getWorkBuddyTarget(cdpUrl);
  const cdp = new CdpSession(target.webSocketDebuggerUrl);
  await cdp.connect();
  try {
    const focused = await cdp.eval(`(() => {
      const el = document.querySelector('[contenteditable="true"]') || document.querySelector('textarea');
      if (!el) return { ok: false, reason: 'No input element found' };
      el.focus();
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      return { ok: true, tag: el.tagName, cls: el.className };
    })()`);

    if (!focused?.ok) {
      throw new Error(focused?.reason || "Failed to focus WorkBuddy input");
    }

    await cdp.send("Input.insertText", { text: prompt });
    await new Promise((r) => setTimeout(r, 200));

    const clicked = await cdp.eval(`(() => {
      const btn =
        document.querySelector('button.cr-send-button') ||
        document.querySelector('button[aria-label="发送"]') ||
        document.querySelector('button[aria-label="Send"]');
      if (btn && !btn.disabled) {
        btn.click();
        return { clicked: true };
      }
      return { clicked: false, hasBtn: !!btn, disabled: btn ? !!btn.disabled : null };
    })()`);

    if (!clicked?.clicked) {
      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
        nativeVirtualKeyCode: 13,
      });
      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
        nativeVirtualKeyCode: 13,
      });
    }

    return { ok: true, method: clicked?.clicked ? "send-button" : "enter-key" };
  } finally {
    cdp.close();
  }
}

export async function readConversationState(cdpUrl) {
  const target = await getWorkBuddyTarget(cdpUrl);
  const cdp = new CdpSession(target.webSocketDebuggerUrl);
  await cdp.connect();
  try {
    return await cdp.eval(`(() => {
      const stopBtn = document.querySelector('button[aria-label*="停止"], button[aria-label*="Stop"], button.cr-stop-button');
      const agents = [...document.querySelectorAll('.cr-agent')];
      if (agents.length > 0) {
        const lastAgent = agents[agents.length - 1];
        const hasFinishedFooter = !!lastAgent.querySelector('.conversation-finished-footer');
        const contentEl =
          lastAgent.querySelector('.cr-agent__content') ||
          lastAgent.querySelector('.cr-markdown') ||
          lastAgent.querySelector('.cr-agent__body') ||
          lastAgent;
        const lastText = (contentEl.innerText || '').trim();
        return {
          isGenerating: !!stopBtn || !hasFinishedFooter,
          hasFinishedFooter,
          messageCount: agents.length,
          lastMessage: lastText.slice(0, 8000),
          lastClass: lastAgent.className
        };
      }
      // Generic fallback if a different client version uses other markdown classes
      const fallback = [...document.querySelectorAll('.cr-markdown, [class*="markdown"]')].filter(el => {
        const r = el.getBoundingClientRect();
        return r.width > 150 && r.height > 10 && el.innerText.trim().length > 0;
      });
      const lastFb = fallback.length > 0 ? fallback[fallback.length - 1] : null;
      return {
        isGenerating: !!stopBtn,
        hasFinishedFooter: !stopBtn && !!lastFb,
        messageCount: fallback.length,
        lastMessage: lastFb ? lastFb.innerText.trim().slice(0, 8000) : '',
        lastClass: lastFb ? lastFb.className : ''
      };
    })()`);
  } finally {
    cdp.close();
  }
}

export async function waitForReplyViaCdp(timeoutMs = 120000, cdpUrl, prevCount = 0) {
  const start = Date.now();
  let lastText = "";
  let stableCount = 0;

  await new Promise((r) => setTimeout(r, 1500));

  while (Date.now() - start < timeoutMs) {
    const state = await readConversationState(cdpUrl);
    const hasNewTurn = state.messageCount > prevCount || prevCount === 0;
    if (!hasNewTurn || state.isGenerating) {
      stableCount = 0;
      lastText = state.lastMessage;
    } else if (state.hasFinishedFooter && state.lastMessage === lastText) {
      stableCount += 1;
      if (stableCount >= 1) {
        return { completed: true, ...state };
      }
    } else {
      lastText = state.lastMessage;
      stableCount = 0;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  const finalState = await readConversationState(cdpUrl);
  return { completed: false, timedOut: true, ...finalState };
}
