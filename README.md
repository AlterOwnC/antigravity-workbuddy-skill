# antigravity-workbuddy-skill

让 **Antigravity**（或任何支持 Skill / STDIO MCP 的 AI 编程助手）直接控制桌面端 **WorkBuddy AI（国际服）** 或 **WorkBuddy（国服）**，实现双 AI 协作闭环：

> **主控 AI 拆解需求并生成提示词 → 自动投递给 WorkBuddy 执行 → 等待生成结束并抓回回复 → 主控 AI 验收代码与测试结果**

本项目基于 [ZhaoXiangyu99/workbuddy-mcp](https://github.com/ZhaoXiangyu99/workbuddy-mcp) 改造与扩展，新增了：
- **双版本独立配置**：支持 **WorkBuddy AI（国际服, `intl`, 默认端口 `9222`）** 与 **WorkBuddy（国服, `cn`, 默认端口 `9223`）**，互不冲突，可按需切换或并行运行。
- **Windows + CDP 全自动闭环**：通过 Chrome DevTools Protocol (`--remote-debugging-port`) 精准填入输入框并提交（不抢占鼠标焦点），等待回复完成并抓回最新文本。
- **零依赖 CLI + 可选 MCP Server**：`scripts/cli.mjs` 仅依赖 Node.js >= 22 内置 API；如需作为 STDIO MCP Server 接入，也可安装依赖后运行 `scripts/mcp-server.mjs`。

---

## 目录结构

```text
antigravity-workbuddy-skill/
├── SKILL.md                  # Antigravity Skill 入口文件
├── README.md                 # 使用说明
├── LICENSE                   # ISC 协议
├── package.json              # 可选 MCP Server 依赖声明
└── scripts/
    ├── cdp-client.mjs        # 零依赖 CDP 客户端（支持 intl / cn 双配置）
    ├── cli.mjs               # 零依赖命令行（setup / status / send / read）
    └── mcp-server.mjs        # 可选 STDIO MCP Server
```

---

## 快速安装为全局 Skill

将本仓库克隆到你的全局 Skills 目录（例如 `~/.agents/skills/workbuddy-bridge`）：

```powershell
git clone https://github.com/AlterOwnC/antigravity-workbuddy-skill.git "$env:USERPROFILE\.agents\skills\workbuddy-bridge"
```

---

## 首次配置与使用

### 1. 选择目标客户端（国际服 vs 国服）

在终端运行一次 `setup`（或直接在对话中让 Antigravity 引导你选择）：

```powershell
# 如果你用的是 WorkBuddy AI（国际服）
node "$env:USERPROFILE\.agents\skills\workbuddy-bridge\scripts\cli.mjs" setup --target intl --exe "E:\PWorkBuddyAI\WorkBuddyAI.exe"

# 如果你用的是 WorkBuddy（国服）
node "$env:USERPROFILE\.agents\skills\workbuddy-bridge\scripts\cli.mjs" setup --target cn --exe "E:\WorkBuddy\WorkBuddy.exe"
```

配置会保存在本地 `config.local.json`（已被 `.gitignore` 忽略）。

### 2. 带调试端口启动 WorkBuddy

- **国际服（WorkBuddy AI，端口 9222）**：
  ```powershell
  Stop-Process -Name WorkBuddyAI -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 2; Start-Process "E:\PWorkBuddyAI\WorkBuddyAI.exe" -ArgumentList "--remote-debugging-port=9222"
  ```
- **国服（WorkBuddy，端口 9223）**：
  ```powershell
  Stop-Process -Name WorkBuddy -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 2; Start-Process "E:\WorkBuddy\WorkBuddy.exe" -ArgumentList "--remote-debugging-port=9223"
  ```

> **提示**：建议右键桌面快捷方式 → 属性 → 在“目标”末尾加上 ` --remote-debugging-port=9222`（国服加 ` --remote-debugging-port=9223`），以后直接双击启动即可。

### 3. 测试连接与指令下发

```powershell
# 检查连接状态
node "$env:USERPROFILE\.agents\skills\workbuddy-bridge\scripts\cli.mjs" status

# 发送指令并等待回复
node "$env:USERPROFILE\.agents\skills\workbuddy-bridge\scripts\cli.mjs" send "你好，请介绍一下你能做什么" 60

# 读取当前最新回复
node "$env:USERPROFILE\.agents\skills\workbuddy-bridge\scripts\cli.mjs" read
```

### 4. 可选：作为 STDIO MCP Server 使用

```powershell
cd "$env:USERPROFILE\.agents\skills\workbuddy-bridge"
npm install
```

在 MCP 配置中注册：

```json
{
  "mcpServers": {
    "workbuddy": {
      "command": "node",
      "args": [
        "C:\\Users\\<你的用户名>\\.agents\\skills\\workbuddy-bridge\\scripts\\mcp-server.mjs"
      ]
    }
  }
}
```

---

## 致谢

本项目基于 [ZhaoXiangyu99/workbuddy-mcp](https://github.com/ZhaoXiangyu99/workbuddy-mcp)（ISC License）进行 Windows 适配、国服/国际服双版本支持、CDP 闭环控制与 Skill 化整合。
