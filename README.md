# dsh-agent-team-tools

把 Agent Team 的**工具行**换成自己的实现，唯一实质改动是 `team:identity` 那三行——
模型的"团队名册"认知从"去找我的队友"改成"名册一开始只有我，队友要靠 `spawn_teammate` 建"。

一个包两个角色：bundle 只在 profile 级插入官方 `agent-team` 运行时与 `ui-agent-team` 面板；
工具行由**每个 Team 预设从自己的子列表里挂**，所以 Team 只在选中的预设里存在。

> 接手继续开发（第 2/3 步未做）看 [HANDOFF.md](HANDOFF.md)。

## 为什么需要它

Lead 读完 `list_agents({})` 拿到只有自己一行，然后判定"除我之外没有队友，那就我自己干"，
任务整个走向单人——哪怕 system prompt 前半段已经写了组建规则。会话证据（`session-a5222a16`，
preset `zcode-ptc-team`）：

* 系统提示词里 `Team formation:` 在偏移 845，`Briefing a teammate` 在 1642——规则确实在。
* 但 `team:identity` 是**模型看到的最后一条消息**（`user/message` seq 22，运行时上下文快照）。
* 推理 seq 30："运行时说我是 Team Lead 名叫 lead，**应该列出 agents**" → `list_agents` 返回
  `[{target:"lead", role:"lead", status:"running"}]` → seq 42："No teammates besides me. So I'll
  do the work myself."
* 31 段推理里 `spawn` 出现 **0 次**。

上游那句 "Use list_agents({}) to find your teammates and their names." 描述的是一个空名册，
而它被写在每请求重发的位置上。同一份事实，位置比措辞更致命。

### 为什么不改 dsh 源码、也不在旁边补一段

三条"外挂修正"都被平台本身封死，与偏好无关：

| 做法 | 为什么不行 |
|---|---|
| 删掉或屏蔽 `team:identity` | 它 `required: true`，`suppressRuntimeContext()` 之后会被重新加回 |
| 用 `system-prompt/assemble` 瀑布改写它的 text | `agent-loop` 在**每次尝试**里调 `refreshContext()`，会把已注册 context 的文本按 provider 重新求值，改写被丢弃。只在 `assemble()` 单测里看是对的，生产里无效 |
| 用同名条目覆盖 | 同一层内重名直接抛异常；官方行注册在更近的 agent 作用域 |

所以要么改 `tool-agent-team/src/index.ts:187`，要么**拥有那一行**。前者要改 dsh 源码（不做），
后者就是这个包。

## 它怎么起作用

两半，两个作用域。`cordis.patch.yml`（bundle）只在 profile 级插入 `agent-team` 运行时与
`ui-agent-team` 面板；这两个是进程级的东西——运行时服务必须被所有 Agent 作用域继承，否则
每个 Agent 会拿到自己的一份名册。

`src/index.js`（library）是工具行，由 `dsh-zcode-team` / `dsh-zcode-ptc-team` 的 preset 子列表
挂载。preset 的插件是**按 Agent** 挂的（`presets.mount(agentCtx, id)`），所以这一行只装进那个
Agent：`apply()` 用 `scopeOf(ctx)` 认出它。注意不能比对象身份——`ctx.plugin` 交给 `apply` 的是挂载
上下文的 **fork**，`ctx === agent.ctx` 永远不成立；作用域标记会穿过 fork 继承下来。

于是"只在 Team 预设里有 Team 工具"由挂载点保证，不再需要一个预设名单。与此同时每个 Team
预设在生成器里门控掉自带的 `tool-subagent-control`（它注册同样的 `send_message` /
`interrupt_agent` / `list_agents`），两侧才不会在加载期撞名。

官方 `tool-agent-team` 从不挂载，所以没有要禁用的行，也没有同名的两行；也因此不需要开启
`@deepseek-ai/dsh-experimental-agent-team-profile`（它在 profile 级禁用三行委派工具）。

## 三份提示词的分工

| 条目 | 类型 | 位置 | 说的事实 |
|---|---|---|---|
| `team:policy` | section | `TEAM_POLICY`（600） | 共享工作目录、写作用域、任务板流程、等待/中断的前提。与上游逐字一致 |
| `team:identity` | context（`required`） | `TEAM_IDENTITY`（125） | 你是谁、名册现在是什么样、队友靠 `spawn_teammate` 产生 |
| `team:formation` | section | `-400` | 什么时候建人、怎么填 `name`/`description`/`prompt`/`context` |
| `team:brief` | section | `-390` | 交给队友的 prompt 必须包含哪四部分、双向报告纪律 |

位置是修的一部分：`-400` / `-390` 都排在 deployment persona（0）**之前**。读在 persona
之前的规则框住了计划，读在 persona 之后的同一条只算对既成计划的补充说明。

空名册这个事实只写在 `team:identity` 里，`team:formation` 不再复述——一份事实一处权威。
`team:brief` 把原先 `dsh-zcode-ptc-team` 与 `dsh-zcode-team` 两份近似但已漂移的文本合并成一份。

## 工具契约不许漂

`src/upstream.js` 是**生成物**，由 `scripts/sync-fork.mjs` 从 harness 检出目录的
`packages/experimental/tool-agent-team/src/index.ts` 抽出九个工具、其值 schema、JSON 渲染器与
policy 文本，只做四处机械改写（`as const`、四个固定签名的类型标注、`TeamTaskId(...)` 品牌调用、
`teamPolicy` 更名）。没有第二行被触碰。

`scripts/check-fork.mjs` 装两道闸：

1. **陈旧**：签入的 `src/upstream.js` 不等于 `render()` 的输出 → 报第一处差异行号。
2. **漂移**：重新生成后的契约不等于 `EXPECTED_TOOLS`（工具名 / 参数键 / 输出 schema 名）→
   逐条报差异。这条才是关键闸门——客户端面板读的是 `agentTeam` projection，预设的委派文字点名
   这些工具，Team 运行时校验这些参数，上游改一个名字必须是决定，不能是静默通过。

上游是 experimental（pre-stable），所以 `apply()` 开头还有一次挂载期自检：`agentTeams` 上
11 个方法缺一个就抛一条点名期望来源的错误，而不是等模型调工具时炸 `not a function`。

## 脚本

```sh
npm run sync    # 重新生成 src/upstream.js（唯一写者）
npm run check   # 陈旧 + 漂移 + 补丁断言
npm run unit    # 13 个用例：经真实 system-prompt 装配断言顺序、文本、门控、抑制、守卫
```

`unit` 里所有断言都走 `systemPrompt.assemble()`，看的就是模型会收到的东西；只查注册表
的单测能通过一份永远到不了请求的文本。

## 目录

```
src/index.js       插件主体：apply / install / 挂载期自检 / Config
src/prompts.js     本包拥有的四份文本与位置常量
src/upstream.js    GENERATED：九个工具 + 值 schema + policy 文本
scripts/sync-fork.mjs   生成器（唯一写者）
scripts/check-fork.mjs  陈旧与漂移闸门
scripts/unit.mjs        装配级单测
scripts/wire-profile.mjs  把本包装进某个 profile（默认 dry-run）
cordis.patch.yml        插入 profile 级两行（agent-team 运行时 / ui-agent-team 面板）
```

## 装进 profile

```sh
node scripts/wire-profile.mjs --profile desktop          # 只打印要改的两处
node scripts/wire-profile.mjs --profile desktop --apply  # 写入，并留时间戳备份
```

依赖项与 bundles 顺序的规则、验证命令、失败模式对照见 [INSTALL.md](INSTALL.md)。

## 已知边界

* 只覆盖工具与提示词。`agent-team` 服务（名册、任务板、日志投影）与 `ui-agent-team` 面板仍是官方
  实现：本包的补丁把它们挂进 profile，但不复制它们的代码。
* 工具名、参数、输出 schema 与上游逐字一致，所以客户端面板与 `team_task_*` 的既有行为不变。
* `promptPresets` 只过滤两段提示词，从不过滤工具：在 Team 里的 Agent 必须要能调工具。
* 作用域由挂载点决定：新增 Team 预设时，在它的子列表里加 `agent-team-tools` 行并门控委派行，
  没有需要同步的名单。
* 卸载只需删掉 profile 的依赖项与 bundle 项：本包不禁用、不覆盖任何别的层的行，不需要额外撤除。
