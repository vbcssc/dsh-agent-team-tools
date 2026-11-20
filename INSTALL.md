# 安装与验证

本包有两个角色，落在两个不同作用域：

| 角色 | 作用域 | 内容 |
|---|---|---|
| bundle（`cordis.patch.yml`） | profile | `agent-team` 运行时 + `ui-agent-team` 面板，仅此两行 |
| library（`src/index.js`） | Team 预设的 Agent 作用域 | 九个 Team 工具与四段提示词 |

工具行不在这里挂：**每个 Team 预设从自己的插件子列表里挂 `dsh-agent-team-tools`**。这样 Team
能力只存在于选中的预设里，别的模式连"要不要过滤"都不用判断。

## 前提

不需要 `@deepseek-ai/dsh-experimental-agent-team-profile`。本包的补丁自己插入运行时与面板两行；
打开那个官方 bundle 反而会把 Team 变成整个 profile 的全局状态，它在 profile 级禁用
`tool-subagent-control`、`tool-subagent`、`tool-subagent-fork`。

## 步骤

### 1. 让 profile 能解析到这个包

与仓库里其它自研插件同样用 `link:`（Windows 上 `node_modules` 是指向源码目录的 junction）：

```json
// <profile>/package.json  dependencies
"dsh-agent-team-tools": "link:D:/docker_and_big_models/开源仓库-分析区/dsh-agent-team-tools"
```

改动前先备份 `package.json`（本仓库惯例：`.bak-<理由>-<时间戳>`）。

### 2. 把本包排进 bundles（只加这一项）

```json
// <profile>/package.json  dsh.profile.bundles —— 追加到最后即可，顺序无要求
"dsh-agent-team-tools"
```

这一步只为运行时与面板。顺序不重要：本包补丁只做 `insert`，不禁用、不替换任何别的层的行。

### 3. 在 Team 预设的插件子列表里挂工具行

预设包（本仓库里是 `dsh-zcode-team` 与 `dsh-zcode-ptc-team`）的生成器各追加一行：

```yaml
          - id: agent-team-tools
            name: 'dsh-agent-team-tools'
```

同一个预设必须把自带的 `tool-subagent-control` 等委派行门控掉，否则两边的
`send_message` / `interrupt_agent` / `list_agents` 会在加载期撞名——三个预设的生成器里
`DISABLED_ROWS` 已经这么做，并由各自的 `check-patch` 断言。

新增一个 Team 预设时要做的是**这两件事**（挂工具行 + 门控委派行），不再有需要同步的名单。

`node scripts/wire-profile.mjs --profile <name> --apply` 做第 1、2 步，改前自动备份。

### 4. 验证

**CLI 拒绝 dump `desktop` profile**（`apps/cli/src/args.ts:85`：`error: profile "desktop" is managed
exclusively by the Electron application`）。做法是把它复制成临时名字再 dump（junction 指回原
`node_modules`，不复制文件）：

```sh
PROF="C:/Users/Administrator/.dsh/profiles"
mkdir -p "$PROF/desktop-verify"
cp "$PROF/desktop/package.json" "$PROF/desktop/cordis.patch.yml" "$PROF/desktop-verify/"
node -e "require('fs').symlinkSync('$PROF/desktop/node_modules','$PROF/desktop-verify/node_modules','junction')"
dsh --profile desktop-verify --dump-config > /c/Users/Administrator/AppData/Local/Temp/dump.txt
grep -n '^- id: agent-team\|^- id: ui-agent-team\|id: agent-team-tools' /c/Users/Administrator/AppData/Local/Temp/dump.txt
rm -rf "$PROF/desktop-verify" /c/Users/Administrator/AppData/Local/Temp/dump.txt
```

期望（2026-11-10 实跑）：

- profile 顶层只有 `- id: agent-team` 与 `- id: ui-agent-team` 两行；
- 整棵树里**没有** `- id: tool-agent-team`（官方工具行从不挂载，所以不需要禁用）；
- `agent-team-tools` 只出现在 `preset-zcode-team` 与 `preset-zcode-ptc-team` 的子列表里；
- `preset-zcode`、`preset-zcode-ptc`、`preset-standard` 的块里**没有**它。

行为探针（重启应用后，在新的 Team 预设会话里）：让 Lead 做一个能拆成两个独立 scope 的请求，

```sh
grep -c spawn_teammate <session>.jsonl   # 修复前是 0
```

反向探针（同样重要）：随便开一个**非 Team** 预设的会话，确认模型侧仍有 `subagent` / `send_message`
这类委派工具，而不是 Team 的 `spawn_teammate`。

### 失败模式对照

| 症状 | 原因 | 处置 |
|---|---|---|
| 加载期报工具重名（`send_message` 等） | 某个 Team 预设没有门控自带的 `tool-subagent-control`，同时又挂了本包行 | 在该预设生成器的 `DISABLED_ROWS` 里补上；三个预设已经这么做 |
| 非 Team 模式里出现 Team 工具 | 本包行被挂到了 profile 级（`cordis.patch.yml` 里又出现 `name: 'dsh-agent-team-tools'`） | 删掉那一行：工具行只属于预设子列表 |
| Team 预设里一个 Team 工具都没有 | 该预设的子列表漏了 `agent-team-tools` 行，或本包没被 profile 解析到 | 先看 §4 的 dump；再看生成器的 `appendTeamToolsRow` |
| 队友回话时没有工具 | 不应发生：队友继承 Lead 的预设，因此同样挂这一行 | 看 `agent.session.header.agentPreset` 是否为该 Team 预设 |
| 启动 warn `patch: entry "tool-agent-team" not found` | 本包 patch 里又加回了对官方行的禁用 | 删掉那条禁用：官方工具行从不挂载 |
| 加载期报 "missing spawnTeammate …" | 上游 `agent-team` API 换了形状 | `npm run sync && npm run check`，审 diff 后再装 |
| 行为探针仍无 `spawn_teammate` | 重启没做，或用的是非 Team 预设 | 重启应用；确认会话选的是 `zcode-team` / `zcode-ptc-team` |

### 回滚

删掉 `dependencies` 里那一行与 `bundles` 里那一项（预设里那一行留着也无害：包名解析不到时
该预设会启动失败并指出它，比静默少工具好）。profile 不会被改动别的行：

```sh
cp package.json.bak-<时间戳> package.json
```

## 预设里的 Team 文字：已撤（2026-11-09）

本包在 agent 作用域注册了 `team:formation` / `team:brief`。三个预设包原来各自挂的提示词行已
全部删除，连同模块、单测、subpath 导出、生成器与断言：

| 包 | 撤掉的 | 留下的反向断言 |
|---|---|---|
| `dsh-zcode-ptc` | `src/team.js`（`dsh-zcode-ptc/team` 行）、`scripts/unit-team.mjs`、`exports["./team"]`、`unit:team` 脚本 | `no Team prompt row is mounted from this package` |
| `dsh-zcode-ptc-team` | `src/brief.js`（`zcode-ptc-team-brief` 行）、`scripts/unit-brief.mjs`、`exports["./brief"]`、`unit` 脚本 | `no Team prompt row is mounted by this preset`（同时覆盖继承来的 `dsh-zcode-ptc/team`） |
| `dsh-zcode-team` | `src/brief.js`（`zcode-team-brief` 行）、`scripts/unit-brief.mjs`、`exports["./brief"]`、`unit` 脚本 | 同上 |

三份 `cordis.patch.yml` 已用各自的 `npm run preset` 重新生成（ptc 15 项、ptc-team 21 项、zcode-team 31 项
`check-patch` 全绿）。谁再把行加回来，闸门当场红。

`verify-mount.mjs` 里原来断言 `src/brief.js` 存在、装配里有 `zcode-*-brief` 段的地方已改成断言
「本包不挂任何提示词段」；这两个脚本本来就需要磁盘上可解析的 dsh 安装，本机跑不了。
