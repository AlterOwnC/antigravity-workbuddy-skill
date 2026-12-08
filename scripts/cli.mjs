import {
  PROFILES,
  CONFIG_PATH,
  resolveTarget,
  saveLocalConfig,
  isCdpAvailable,
  sendPromptViaCdp,
  readConversationState,
  waitForReplyViaCdp,
} from "./cdp-client.mjs";

const rawArgs = process.argv.slice(2);

function parseArgs(args) {
  const flags = {};
  const pos = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = args[i + 1];
      if (next && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      pos.push(a);
    }
  }
  return { cmd: pos[0], pos: pos.slice(1), flags };
}

const { cmd, pos, flags } = parseArgs(rawArgs);
const targetInfo = resolveTarget(flags.target);

if (!cmd || cmd === "help") {
  console.log("Usage:");
  console.log("  node cli.mjs setup --target <intl|cn> [--exe <path>] [--port <port>]");
  console.log("  node cli.mjs status [--target <intl|cn>]");
  console.log('  node cli.mjs send "<prompt>" [timeoutSec] [--target <intl|cn>]');
  console.log("  node cli.mjs read [--target <intl|cn>]");
  process.exit(0);
}

if (cmd === "setup") {
  const key = flags.target;
  if (!key || !PROFILES[key]) {
    console.error("Error: --target must be 'intl' (WorkBuddy AI 国际服) or 'cn' (WorkBuddy 国服)");
    process.exit(1);
  }
  const base = PROFILES[key];
  const cfg = {
    target: key,
    label: base.label,
    processName: base.processName,
    exePath: flags.exe || base.defaultExe,
    cdpPort: Number(flags.port || base.cdpPort),
    updatedAt: new Date().toISOString(),
  };
  saveLocalConfig(cfg);
  console.log(JSON.stringify({ savedTo: CONFIG_PATH, config: cfg }, null, 2));
  process.exit(0);
}

if (cmd === "status") {
  const ok = await isCdpAvailable(targetInfo.cdpUrl);
  console.log(
    JSON.stringify(
      {
        configured: targetInfo.configured,
        target: targetInfo.id,
        label: targetInfo.label,
        processName: targetInfo.processName,
        exePath: targetInfo.exePath,
        cdpUrl: targetInfo.cdpUrl,
        cdpAvailable: ok,
      },
      null,
      2
    )
  );
  process.exit(ok ? 0 : 1);
}

if (cmd === "read") {
  const state = await readConversationState(targetInfo.cdpUrl);
  console.log(JSON.stringify({ target: targetInfo.id, ...state }, null, 2));
  process.exit(0);
}

if (cmd === "send") {
  const prompt = pos[0];
  const timeoutSec = Number(pos[1] || 120);
  if (!prompt) {
    console.error("Error: missing prompt");
    process.exit(1);
  }
  const before = await readConversationState(targetInfo.cdpUrl).catch(() => ({ messageCount: 0 }));
  const sent = await sendPromptViaCdp(prompt, targetInfo.cdpUrl);
  const reply = await waitForReplyViaCdp(
    Math.max(5, timeoutSec) * 1000,
    targetInfo.cdpUrl,
    before.messageCount || 0
  );
  console.log(JSON.stringify({ target: targetInfo.id, sent, reply }, null, 2));
  process.exit(0);
}

console.error(`Unknown command: ${cmd}`);
process.exit(1);
