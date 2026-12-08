---
name: workbuddy-bridge
description: 通过本地 CDP 调试端口控制桌面端 WorkBuddy AI（国际服）或 WorkBuddy（国服），实现双 AI 协作（主控 AI 拆解需求并下发提示词给 WorkBuddy 执行，等其完成后读取回复并验收代码改动）。Use when 用户要求让 WorkBuddy AI / WorkBuddy 干活、给 WorkBuddy 下发指令、查看 WorkBuddy 回复或进行双 AI 协作。
---

# WorkBuddy Bridge Skill

本 Skill 支持同时适配两个桌面客户端版本：
- **`intl`（WorkBuddy AI 国际服）**：进程名 `WorkBuddyAI`，默认 CDP 端口 `9222`
- **`cn`（WorkBuddy 国服）**：进程名 `WorkBuddy`，默认 CDP 端口 `9223`

控制脚本位于本 Skill 目录下的 `scripts/cli.mjs`（零外部 npm 依赖，Node.js >= 22 即可运行）。

---

## 1. 首次使用 / 目标客户端选择（必须先确认）

先运行状态检查（将 `<SKILL_DIR>` 替换为本 `SKILL.md` 所在目录）：

```powershell
node "<SKILL_DIR>/scripts/cli.mjs" status
```

1. **若输出中 `"configured": false`**（尚未保存本地配置）：
   - **必须先向用户提问确认**是要控制 **WorkBuddy AI（国际服 `intl`）** 还是 **WorkBuddy（国服 `cn`）**，以及实际 `.exe` 安装路径（如未自定义则使用默认路径）。
   - 用户确认后执行一次保存配置：
     ```powershell
     # 国际服示例
     node "<SKILL_DIR>/scripts/cli.mjs" setup --target intl --exe "E:\PWorkBuddyAI\WorkBuddyAI.exe"

     # 国服示例
     node "<SKILL_DIR>/scripts/cli.mjs" setup --target cn --exe "E:\WorkBuddy\WorkBuddy.exe"
     ```
2. **若 `"cdpAvailable": false`**（调试端口未开启）：
   - 提示用户在**本机交互式桌面 PowerShell** 中运行对应版本的带端口重启命令：
   - **国际服（WorkBuddy AI，端口 9222）**：
     ```powershell
     Stop-Process -Name WorkBuddyAI -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 2; Start-Process "E:\PWorkBuddyAI\WorkBuddyAI.exe" -ArgumentList "--remote-debugging-port=9222"
     ```
   - **国服（WorkBuddy，端口 9223）**：
     ```powershell
     Stop-Process -Name WorkBuddy -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 2; Start-Process "E:\WorkBuddy\WorkBuddy.exe" -ArgumentList "--remote-debugging-port=9223"
     ```

---

## 2. 常用调度命令

- **发送指令并等待执行完成（默认超时 120 秒）**：
  ```powershell
  node "<SKILL_DIR>/scripts/cli.mjs" send "<提示词内容>" 120
  ```
  > 如需临时指定另一版本，可追加 `--target intl` 或 `--target cn`。

- **仅读取 WorkBuddy 当前最新回复与生成状态**：
  ```powershell
  node "<SKILL_DIR>/scripts/cli.mjs" read
  ```

---

## 3. 双 AI 协作标准流程

1. **拆解需求并下发提示词**：明确目标项目/文件绝对路径、具体改动、约束和自检要求。
2. **等待执行并抓回回复**：通过 `cli.mjs send` 投递给 WorkBuddy 并获取回复摘要。
3. **独立验收代码**：不要只凭文字回复下结论——亲自读取被修改的文件、`git diff` 或运行测试，确认无误后再向用户汇报或继续下发下一步任务。
