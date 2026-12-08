// Cross-platform MCP Bridge Server for WorkBuddy AI (International) & WorkBuddy (China)
// Based on ZhaoXiangyu99/workbuddy-mcp (ISC) with Windows + CDP closed-loop extensions.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  resolveTarget,
  isCdpAvailable,
  sendPromptViaCdp,
  readConversationState,
  waitForReplyViaCdp,
} from "./cdp-client.mjs";

const INBOX_DIR =
  process.env.WORKBUDDY_INBOX_DIR ||
  path.join(os.homedir(), "WorkBuddy", "inbox");
const SUBMIT_DEEPLINK = process.env.WORKBUDDY_SUBMIT_DEEPLINK || "";
const IS_WIN = process.platform === "win32";

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, opts, (err, stdout, stderr) => {
      if (err) reject(err);
      else resolve({ stdout, stderr });
    });
  });
}

function withTimeout(promise, ms = 3000) {
  return Promise.race([
    promise,
    new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms)),
  ]);
}

async function copyToClipboard(text) {
  if (IS_WIN) {
    await withTimeout(
      run(
        "powershell",
        ["-NoProfile", "-Command", "Set-Clipboard -Value $env:WORKBUDDY_CLIP_TEXT"],
        { env: { ...process.env, WORKBUDDY_CLIP_TEXT: text } }
      ),
      3000
    );
  } else {
    await withTimeout(run("pbcopy", [], { input: text }), 3000);
  }
}

async function openTarget(urlOrPath) {
  if (IS_WIN) {
    await withTimeout(run("cmd", ["/c", "start", "", urlOrPath]), 3000);
  } else {
    await withTimeout(run("open", [urlOrPath]), 3000);
  }
}

async function writeInbox(prompt, title) {
  await fs.mkdir(INBOX_DIR, { recursive: true });
  const stamp = new Date()
    .toISOString()
    .replace(/[:.]/g, "-")
    .replace("T", "_")
    .slice(0, 19);
  const slug = (title || "task")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "-")
    .slice(0, 40);
  const file = path.join(INBOX_DIR, `${stamp}-${slug || "task"}.md`);
  const body = `# ${title || "WorkBuddy 任务"}\n\n> 通过 antigravity-workbuddy-skill 交接\n> 时间: ${new Date().toLocaleString()}\n\n${prompt}\n`;
  await fs.writeFile(file, body, "utf8");
  return file;
}

async function openWorkBuddy(targetPage, exePath) {
  const links = {
    home: "workbuddy://home",
    "my-files": "workbuddy://my-files?tab=cloudFiles",
  };
  const url = links[targetPage] || "workbuddy://home";
  try {
    await openTarget(url);
  } catch {
    try {
      if (IS_WIN) {
        await withTimeout(run(exePath, []), 3000);
      } else {
        await withTimeout(run("open", ["-a", "WorkBuddy"]), 3000);
      }
    } catch {}
  }
}

const server = new McpServer({
  name: "workbuddy-bridge",
  version: "1.0.0",
});

server.tool(
  "workbuddy_handoff",
  "把一项子任务交接给 WorkBuddy（支持国际服 WorkBuddy AI 与国服 WorkBuddy）。若已开启 CDP 调试端口会自动填入并提交，否则回退到收件箱 + 剪贴板。",
  {
    prompt: z.string().describe("要交给 WorkBuddy 执行的任务描述"),
    title: z.string().optional().describe("任务标题（可选）"),
    target: z.enum(["intl", "cn"]).optional().describe("目标版本：intl=WorkBuddy AI 国际服, cn=WorkBuddy 国服"),
    autoSubmit: z.boolean().optional().default(true).describe("检测到 CDP 时是否自动提交（默认 true）"),
  },
  async ({ prompt, title, target, autoSubmit }) => {
    const tInfo = resolveTarget(target);
    const file = await writeInbox(prompt, title);
    try {
      await copyToClipboard(prompt);
    } catch {}

    let cdpResult = null;
    let cdpError = null;
    if (autoSubmit && (await isCdpAvailable(tInfo.cdpUrl))) {
      try {
        cdpResult = await sendPromptViaCdp(prompt, tInfo.cdpUrl);
      } catch (err) {
        cdpError = err?.message || String(err);
      }
    }

    if (!cdpResult) {
      let opened = "workbuddy://home";
      if (SUBMIT_DEEPLINK) {
        const url = SUBMIT_DEEPLINK.replace("{prompt}", encodeURIComponent(prompt));
        try {
          await openTarget(url);
          opened = url;
        } catch {
          await openWorkBuddy("home", tInfo.exePath);
        }
      } else {
        await openWorkBuddy("home", tInfo.exePath);
      }

      const text =
        `已把任务交接给 ${tInfo.label}（剪贴板模式）。\n` +
        `- 收件箱文件: ${file}\n` +
        `- 任务已复制到剪贴板，可直接在客户端粘贴。\n` +
        `- 已打开: ${opened}\n` +
        (cdpError ? `- CDP 自动提交未成功(${cdpError})，已回退到剪贴板模式。` : "");
      return { content: [{ type: "text", text }] };
    }

    const text =
      `已通过 CDP 自动向 ${tInfo.label} 发送并提交任务。\n` +
      `- 收件箱文件: ${file}\n` +
      `- 提交方式: ${cdpResult.method}\n` +
      `可使用 workbuddy_read_last_reply 查看最新执行结果。`;
    return { content: [{ type: "text", text }] };
  }
);

server.tool(
  "workbuddy_send_and_wait",
  "通过 CDP 向 WorkBuddy 发送指令并等待其生成完成，返回最新回复文本。",
  {
    prompt: z.string().describe("要发送给 WorkBuddy 的指令"),
    title: z.string().optional().describe("任务标题（可选）"),
    target: z.enum(["intl", "cn"]).optional().describe("目标版本：intl=WorkBuddy AI 国际服, cn=WorkBuddy 国服"),
    timeoutSec: z.number().optional().default(120).describe("最长等待秒数（默认 120）"),
  },
  async ({ prompt, title, target, timeoutSec }) => {
    const tInfo = resolveTarget(target);
    const file = await writeInbox(prompt, title);
    const before = await readConversationState(tInfo.cdpUrl).catch(() => ({ messageCount: 0 }));
    const sendRes = await sendPromptViaCdp(prompt, tInfo.cdpUrl);
    const reply = await waitForReplyViaCdp(
      Math.max(5, timeoutSec) * 1000,
      tInfo.cdpUrl,
      before.messageCount || 0
    );
    const text =
      `[${tInfo.label} 执行${reply.completed ? "完成" : "超时/进行中"}]\n` +
      `- 收件箱记录: ${file}\n` +
      `- 提交方式: ${sendRes.method}\n` +
      `- 仍在生成: ${reply.isGenerating}\n` +
      `- 最新回复:\n\n${reply.lastMessage || "(暂未捕获到文本输出)"}`;
    return { content: [{ type: "text", text }] };
  }
);

server.tool(
  "workbuddy_read_last_reply",
  "通过 CDP 读取 WorkBuddy 当前会话的最新回复与生成状态。",
  {
    target: z.enum(["intl", "cn"]).optional().describe("目标版本：intl=WorkBuddy AI 国际服, cn=WorkBuddy 国服"),
  },
  async ({ target }) => {
    const tInfo = resolveTarget(target);
    const state = await readConversationState(tInfo.cdpUrl);
    const text =
      `[${tInfo.label} 状态]\n` +
      `- 仍在生成: ${state.isGenerating}\n` +
      `- 捕获消息数: ${state.messageCount}\n` +
      `- 最新内容:\n\n${state.lastMessage || "(暂无内容)"}`;
    return { content: [{ type: "text", text }] };
  }
);

server.tool(
  "workbuddy_open",
  "打开 WorkBuddy 的某个界面（home / my-files）。",
  {
    page: z.enum(["home", "my-files"]).default("home").describe("打开的目标界面"),
    target: z.enum(["intl", "cn"]).optional().describe("目标版本：intl=WorkBuddy AI 国际服, cn=WorkBuddy 国服"),
  },
  async ({ page, target }) => {
    const tInfo = resolveTarget(target);
    await openWorkBuddy(page, tInfo.exePath);
    return {
      content: [{ type: "text", text: `已打开 ${tInfo.label} (${page})。` }],
    };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
