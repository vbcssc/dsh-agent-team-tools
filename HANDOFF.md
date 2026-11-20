# 交接文档 — dsh-agent-team-tools（把团队模式提取成独立插件）

> 写于 2026-11-09 12:55（Asia/Shanghai）。给**零上下文的新会话**接手用。
> 产出目录：`D:\docker_and_big_models\开源仓库-分析区\dsh-agent-team-tools`
> **进度：第 1 步（包本体）已完成，全部闸门绿；第 2 步（接进 profile）与第 3 步（撤掉预设里的重复文本）未做。**
>
> **新会话第一句可以直接用：** 读 `D:/docker_and_big_models/开源仓库-分析区/dsh-agent-team-tools/HANDOFF.md`，按 §9 的顺序继续，动手前先跑 §4 的基线闸门。

## 版本基线（2026-11-09 更新）

* 检出 `deepseek-harness` 已从 `dsh-v0.2.1-rc.3`（1f81c047fc）切到 **`dsh-v0.2.2-rc.1`**（66491b05e3），
  版本号 0.2.2-rc.1，与应用端一致。
* **本包的 fork 源没有变**：`packages/experimental/tool-agent-team/src/index.ts` 在两个 tag 之间**零改动**，
  生成文件头的 `sha256: 9a0970cc…` 前后一致，`npm run check` / `npm run unit` 全绿。
* 0.2.2-rc.1 在 Team 周边实际改了这些：
  * `agent-team/src/index.ts`：`journal` / `roster` / `tasks` 改由 `protected async [Service.init]()` 初始化，
    投影句柄改从 `ctx.sessionProjections.register()` 的返回值取得——**TeamService 的公开方法未变**，
    本包 `REQUIRED_TEAM_METHODS` 的 11 项自检依然成立。
  * `agent-team-profile/cordis.patch.yml`：删掉了 `- id: tool-subagent-list-agents / disabled: true`。
  * `bundle/base`：`tool-subagent-list-agents` 这一行**整个消失**；`@deepseek-ai/dsh-tool-subagent-control`
    不再导出 `./list-agents` 子路径，`list_agents` 已并入主行注册（`send_message` / `interrupt_agent` /
    `list_agents` 现在由同一个 `tool-subagent-control` 行注册）。
* 拉 tag 之前工作区有一处未提交改动（`packages/core/agent/src/index.ts` 顶部一行注释），已 `git stash`，
  需要时 `git stash list` 找回。

---

## 0. 一句话

把 Agent Team 的**工具行**换成自己的实现，唯一实质改动是 `team:identity` 那三行——模型的
「团队名册」认知从「去找我的队友」改成「名册一开始只有我，队友靠 `spawn_teammate` 建」。
因为这一行是 **profile 级**（不是 preset 级），换一次之后该 profile 里**所有预设**
（`zcode-ptc-team` / `zcode-team` / `zcode-ptc` / `standard` / 以后新写的）自动继承。

硬约束（用户明确指定）：**不改 dsh（DeepSeek Harness）源码**；只改用户自研插件。

---

## 1. 要修的是什么

症状：Lead 调完 `list_agents({})` 拿到只有自己一行，然后判定「除我之外没有队友，那就我自己干」，
整个任务走向单人——哪怕 system prompt 前半段已经写了组建规则。

会话证据（`session-a5222a16`，preset `zcode-ptc-team`，模型 `deepseek-v4.1-flash` / provider
`xiaosheng`）：

* system prompt 共 126,771 字符，`Team formation:` 在偏移 845、`Briefing a teammate` 在 1642——规则确实在；
* 但 `team:identity` 是**模型看到的最后一条消息**（`user/message` seq 22，运行时上下文快照）；
* 推理 seq 30：「运行时说我是 Team Lead 名叫 lead，**应该列出 agents**」→ `list_agents` 返回
  `[{target:"lead", role:"lead", status:"running"}]` → seq 42：「No teammates besides me. So I'll do the work myself.」；
* 31 段推理里 `spawn` 出现 **0 次**。

上游那句 `Use list_agents({}) to find your teammates and their names.` 描述的是一个**空名册**，
而它被写在每请求重发的位置上。同一份事实，位置比措辞更致命。

会话日志（zstd，**108 个拼接帧**，需按魔数 `28 b5 2f fd` 切分后逐帧解压）：

```
C:\Users\Administrator\.dsh\sessions\--D-docker_and_big_models-~5355~7247~673A~7A0B~5E8F~6A21~62DF~5668-~5355~7247~673A~7A0B~5E8F~8C03~8BD5-~5B89~5BCC~83B1STM32F429~8C03~8BD5--\
  session-a5222a16-5e14-4911-a860-a85d5446abf0\session.v4.jsonl.zstd
```

（`zlib.zstdDecompressSync` 直接读只会得到 1 行——只解了第一帧，这是踩过的坑。）

---

## 2. 为什么必须「拥有那一行」

三条「外挂修正」都被平台本身封死，与实现偏好无关：

| 做法 | 为什么不行 | 证据 |
|---|---|---|
| 删掉/屏蔽 `team:identity` | 它 `required: true`，`suppressRuntimeContext()` 之后会被重新加回 | `packages/core/system-prompt/src/index.ts` |
| 用 `system-prompt/assemble` 瀑布改写它的 text | `agent-loop` 在**每次尝试**里调 `refreshContext()`，把已注册 context 按 provider 重新求值，改写被丢弃。只在 `assemble()` 单测里看是对的，生产里无效 | `packages/core/agent-loop/src/agent.ts:411` |
| 用同名条目覆盖 | 同一层内重名直接抛；官方行注册在更近的 agent 作用域 | `packages/core/scope/src/store.ts` 的 `NamedEntries.insert` |

所以只能替换那一行。上游真正该改的是
`packages/experimental/tool-agent-team/src/index.ts` 里 identity 的 Lead 分支
（值得单独提 issue/PR，但本任务明确不做）。

---

## 3. 已完成（第 1 步）

```
src/index.js              197  插件主体：apply / install / 挂载期自检 / Config
src/prompts.js             93  本包拥有的四份文本与位置常量
src/upstream.js           374  GENERATED —— 九个工具 + 值 schema + JSON 渲染器 + policy 文本
scripts/sync-fork.mjs     204  生成器（唯一写者，四处机械改写并逐条断言命中）
scripts/check-fork.mjs    280  陈旧 + 漂移 + 补丁三道断言
scripts/unit.mjs          286  13 个装配级用例
scripts/wire-profile.mjs  106  把本包装进某个 profile（默认 dry-run）
cordis.patch.yml           25  禁用官方行 + 插入自己
README.md / INSTALL.md          原理与安装/失败模式对照
```

闸门状态：`npm run check` → 3 PASS；`npm run unit` → **13 passed, 0 failed**。

### 3.1 替换关系

官方 `@deepseek-ai/dsh-experimental-agent-team-profile` 插三行：
`agent-team`（运行时）、`tool-agent-team`（本包要顶替）、`ui-agent-team`（客户端名册面板）。
**后两者保持官方**，本包只换中间那一行。客户端面板读 `agentTeam` projection、不读工具名，
所以工具契约不变它就不受影响。

`cordis.patch.yml` 内容：

```yaml
- id: tool-agent-team
  name: '@deepseek-ai/dsh-experimental-tool-agent-team'   # 断言，不是覆盖，见 §6
  disabled: true

- insert:
    - id: tool-agent-team-mode
      name: 'dsh-agent-team-tools'
      config:
        interrupt: true
        freshProvider: spawn
        forkProvider: fork
```

### 3.2 四个落地决定（为什么不是另一种写法）

1. **完全不 import 上游 experimental 包。** `TeamTaskId` 是纯编译期品牌
   （`agent-team/src/types.ts:28` → `return id as TeamTaskId`），而且
   `@deepseek-ai/dsh-experimental-agent-team` 从 profile 插件解析不到（实测 `MODULE_NOT_FOUND`，
   只有 app 内部有）。生成器把 `TeamTaskId(x)` 降为 `x`，并断言生成物里不再出现该标识符。
2. **工具块整体生成，不手抄。** 手抄副本在上游加第十个工具时会静默失真。`check-fork` 装两道闸：
   *陈旧*（签入 ≠ `render()`，报第一处差异行号）与 *漂移*（重新生成后的工具名/参数键/输出 schema
   ≠ `EXPECTED_TOOLS`，逐条报差异）。前者抓「没重新生成」，后者抓「重新生成了但契约变了」。
3. **提示词一份事实一处权威**：`team:identity`（每请求、`required`）只说名册现状与创造方式；
   `team:formation`（order -400）只讲何时建人、字段怎么填；`team:brief`（-390）讲四段式 brief
   与双向报告。两个 order 都排在 deployment persona（0）之前——读在 persona 之前的规则框住计划，
   读在之后的同一条只算补充说明。
4. **`promptPresets` 只过滤两段提示词，从不过滤工具**（在 Team 里的 Agent 必须要能调工具）。缺省 = 全给。

### 3.3 测试测的是模型会收到什么

全部走真实 `systemPrompt.assemble()`，不是查注册表（只查注册表的单测能通过一份永远到不了请求的文本）：

* formation → brief → persona 的渲染次序；
* identity 文本必须点名 `spawn_teammate`、必须不含 `find your teammates`、必须把单行名册说成
  「正常起点而非上限」；
* **identity 在 `suppressRuntimeContext()` 之后仍存活**，同一次装配里另挂一个可选 context
  作为对照必须被抑制（否则这条用例什么也没证明）；
* `promptPresets` 过滤提示词但保留全部工具；预设未解析的 teammate 仍被服务；
* `interrupt: false` 同时撤下工具与 policy 里那句 `interrupt_agent`；
* `agentTeams` 缺方法时加载期点名报错；
* 真以 `ctx.plugin(module, {})` 挂载一次（bundle 行就是这么挂的）。

注意：装配后的 context 条目只有 `{name, text}`，**没有 `required` 字段**（见 `resolveContext()`
的实现），所以「必需」这条只能靠「抑制后仍存活」来断言。

---

## 4. 验证命令（复制即用）

```sh
cd "D:/docker_and_big_models/开源仓库-分析区/dsh-agent-team-tools"
npm run sync    # 重新生成 src/upstream.js（唯一写者）
npm run check   # 期望 3 行 PASS
npm run unit    # 期望 13 passed, 0 failed
node scripts/wire-profile.mjs --profile desktop   # 接线 dry-run，只打印不写
```

`node_modules` 是指向 `../dsh-zcode/node_modules` 的 Windows junction（已建好），
测试依赖从那里解析（`@deepseek-ai/cordis` / `dsh-tools` / `dsh-system-prompt` / `dsh-scope`）。

---

## 5. 未完成

### 5.1 第 2 步：接进 profile —— **已完成（2026-11-09 14:24，待重启生效）**

**结论先说：只在 Team 预设里生效，其它模式一行都没改。** 用户明确要求"不要别的模式失去委派工具"，
所以做法从"打开官方 Team 层"改成了"本包自带作用域开关"。

#### 动手时发现的三件事

1. **官方 Team 层在本 profile 里根本没装。** `@deepseek-ai/dsh-experimental-agent-team-profile`
   不在 `bundles` 里，是可选 bundle（`packages/util/official-bundles/src/bundles.ts` 的
   `OPTIONAL_BUNDLES`），出厂全关；`~/.dsh/cordis.patch.yml` 是 `[]`；标准预设与各 profile patch
   里也没有那三行。所以本包的行即使挂上去也永远 pending（`inject` 的 `agentTeams` 不存在）——
   这是当初 Lead 说 "No teammates besides me" 的硬件层原因之一。
2. **profile 级的委派行本来就被 `dsh-web-app` 禁用**（dump 里注释写着 `# == dsh-base, patched by
   dsh-web-app`）。各模式的委派工具来自**预设自己的子列表**（standard 预设、`preset-minimal-plus`、
   `preset-embedded-fullstack` 都各自挂 `tool-subagent-control` / `tool-subagent` / `tool-subagent-fork`）。
3. **本包是 profile 级行，装进每个 agent**（`agent/created` + `tryMembership`）。若不加作用域，
   它会与每个预设自带的 `tool-subagent-control` 撞三个工具名（`send_message` / `interrupt_agent` /
   `list_agents`），加载即失败。官方层的解法是全局禁用那三行——与本用户的要求正好相反。

#### 因此新增的作用域开关

`src/index.js` 的 `Config` 加了 `activePresets: string[]`：**没列出的预设拿不到本行任何东西**
（policy、Lead 身份、组建/简报、九个工具全都不装），于是它可以照常挂自己的委派行；
没有预设的 agent（队友）一律服务。与既有的 `promptPresets`（只过滤两段文字、工具永远保留）并存，
区别写进了 JSDoc 与单测。

`cordis.patch.yml` 同时改成**只 insert、不禁用任何行**：插入 `agent-team`（服务）、`ui-agent-team`
（面板）、`tool-agent-team-mode`（本包，带 `activePresets: [zcode-ptc-team, zcode-team]`）。
官方工具行不挂，所以没有要禁用的行、没有告警、也没有同名的两行。

#### 落地状态

* profile：`dependencies` 加 `link:…/dsh-agent-team-tools`，`bundles` 末尾追加本包（22 项），
  官方 Team 层已确认**不在**列表里；`node_modules\dsh-agent-team-tools` 是 junction。
* 验证（临时 profile `desktop-verify` 实跑 `--dump-config`）：`agent-team` / `ui-agent-team` /
  `tool-agent-team-mode`（含 `activePresets`）三层相邻，整棵树无 `tool-agent-team`，无本包 warn。
* 闸门：`npm run check` 4 PASS（含新的补丁契约断言）、`npm run unit` 16/16（新增 3 条 `activePresets`）。
* 改动前备份：`cordis.patch.yml.bak-active-presets-20261109-1420`、`src/index.js.bak-active-presets-20261109-1420`、
  `scripts/unit.mjs.bak-active-presets-20261109-1435`、`INSTALL.md.bak-scoped-20261109-1440`、
  profile `package.json.bak-drop-team-layer-2026-11-09T0628Z`。

#### 剩下要人做的

重启应用 → 在 `zcode-team` / `zcode-ptc-team` 会话里跑行为探针（`grep -c spawn_teammate`，修前 0）；
再随便开一个非 Team 预设，确认委派工具（`subagent` / `send_message`）仍在。

#### 新增 Team 预设时

把预设 id 加进 `cordis.patch.yml` 的 `activePresets`；Team 预设自己的子列表里要继续禁用
`tool-subagent-control`（本仓库三个预设的生成器已经这么做）。


### 5.2 第 3 步：撤掉三个预设里重复的 Team 文字 —— **已完成（2026-11-09）**

本包现在同时拥有提示词与工具，预设侧那三份同名内容就是第二处真相。撤掉的东西：

| 包 | 撤掉 | 反向断言 |
|---|---|---|
| `dsh-zcode-ptc` | `src/team.js`、`unit-team.mjs`、`exports["./team"]`、`unit:team` 脚本、生成器里的 `zcode-ptc-team` 行 | `no Team prompt row is mounted from this package` |
| `dsh-zcode-ptc-team` | `src/brief.js`、`unit-brief.mjs`、`exports["./brief"]`、`unit` 脚本、生成器里的 `appendBriefRow()` | `no Team prompt row is mounted by this preset`（含继承来的 `dsh-zcode-ptc/team`） |
| `dsh-zcode-team` | 同上（`appendBriefRow()` 一并删掉） | 同上 |

三份 patch 已重新生成并复跑：ptc 14/14、ptc-team 20/20、zcode-team 30/30。
README / INSTALL / `src/index.js` 的 JSDoc 里描述 `src/brief.js`、`src/team.js` 的段落全部改成
「已撤 + 现在由谁提供」；`verify-mount.mjs` 里对已删文件的断言改成断言「本包不挂提示词段」。

副作用：`dsh-zcode-ptc-team` 与 `dsh-zcode-team` 不再有 `npm run unit`（唯一的单测测的就是那个段）。


### 5.3 回归：PTC 预设丢过 `run_code`（2026-11-09 已修）

**症状**：新会话里 `zcode-ptc` 不再只给 `run_code`，模型改用 `bash`。

**原因**：0.2.2 取消了 `tools.presentAs(mode)`，改成按作用域选执行器——`@deepseek-ai/dsh-bundle-base`
声明两行（`tool-executor-native` 生效、`tool-executor-ptc` 带 `disabled: true`），preset 在自己的子列表里
再挂一次 `tool-executor-ptc` 就在该作用域切换到 PTC。本机手工改过的那份 patch 正是这么做的
（`- id: tool-executor-ptc` / `name: '@deepseek-ai/dsh-tool-executor-ptc'`），而生成器里没有这条规则：
`ptcRows()` 发的是空插件行 `- id: zcode-ptc`。于是每次 `npm run preset` 都把执行器行冲掉。

**更糟的是闸门在钉死坏状态**：`check-patch.mjs` 里有一条 `no row mounts a harness tool executor in its
place`（断言 patch **不含** `@deepseek-ai/dsh-tool-executor-ptc`），它保证了这个缺陷不会被发现。

**修法**：`ptcRows()` 首发 `tool-executor-ptc` 行，其次 `zcode-ptc-lead`；`check-patch.mjs` 改成三条——
执行器行存在、未被 `disabled: true` 门控、空插件行 `name: 'dsh-zcode-ptc'` 不得出现。
`dsh-zcode-ptc-team` 继承 ptc 的 render，因此自动一起修好（两份 patch 都已在第 457/444 行附近挂上该行）。

**为什么没有断言拦住**：`scripts/unit-ptc.mjs` 仍断言已被移除的 `tools.presentAs`，长期 4/8 红，
等于这个包没有可信的行为闸门。待重写为「挂执行器的作用域只暴露 `run_code`、未挂的保持原生、dispose 后恢复」。

**教训**：生成器与手工产物冲突时，先判断手工那份是不是**新事实落地**（这里是 0.2.2 的执行器模型），
而不是默认它是被否决的实验；否则「重新生成」等于回滚一个正确的修复。


### 5.4 工具行改由 Team 预设挂载（2026-11-10，取代 §5.1 的 `activePresets` 部分）

**动机**：`activePresets` 是给 profile 级行打的补丁概念，失效方式是静默的——新增 Team 预设忘了
加进名单，那个预设就没有 Team 工具，没有任何报错。改成"工具行由预设自己挂"后，作用域由挂载点
保证。

**落点**：

| 半边 | 挂载点 | 内容 |
|---|---|---|
| bundle | profile | `agent-team` 运行时 + `ui-agent-team` 面板，仅此两行 |
| library | Team 预设在 Agent 作用域的插件子列表 | 九个工具 + 四段提示词 |

`src/index.js` 的认领规则改成按作用域：`scopeOf(agent.ctx) === scopeOf(ctx)`。
**第一次做错了**：用 `agent.ctx === ctx` 比对象身份。`ctx.plugin` 交给 `apply` 的是挂载上下文的
fork，身份永远不等（实测：`apply ctx === agentCtx ? false`，而 `scopeOf(apply ctx)` 仍是该 Agent 的
作用域键），于是预设里一行工具都没装上；单测当时直接 `apply(agentScope.ctx, …)` 调用，掩盖了这个
差异。现在 `scopeOf(ctx)` 在 Agent 作用域之外为 `undefined` 时**加载即抛错**，单测也改用
`ctx.plugin(Module, config)` 走真实挂载路径。`activePresets` 与 `servesPreset()` 已删除。

**预设侧**：`dsh-zcode-team` 与 `dsh-zcode-ptc-team` 的生成器各加 `appendTeamToolsRow()`，
在子列表末尾追加 `- id: agent-team-tools` / `name: 'dsh-agent-team-tools'`，`check-patch` 各加一条
"the Team tool row is mounted by this preset"。两个包的 `peerDependencies` 加 `dsh-agent-team-tools`。

**为什么不把运行时也放进预设**：`TeamService extends Service`，挂载点决定实例数；preset 插件按
Agent 挂载，所以它进预设就变成"每个 agent 一份名册"，Lead 与队友互相看不见，`send_message` /
`wait_agent` 全部失效。官方也只在 profile 级挂它。代价是非 Team 会话里存在一个空闲服务，外加
工具栏一个 `团队` 按钮（`TeamAction.tsx` 的触发按钮无条件渲染，无 team 时点开显示"不可用"）。

**验证**：临时 profile dump 显示 profile 顶层只有 `agent-team` / `ui-agent-team`；`agent-team-tools`
只出现在 `preset-zcode-team` 与 `preset-zcode-ptc-team` 的块里，`preset-zcode` / `preset-zcode-ptc` /
`preset-standard` 都没有。闸门：`dsh-agent-team-tools` 3 PASS + 14/14 单测；三个预设 15/21/31。


### 5.2 第 3 步：撤掉预设里的重复文本

不做也能跑，但会留下重复：本包已在 agent 作用域注册 `team:formation` / `team:brief`，
预设包里还各有一段旧文本。

| 包（都在 `D:\docker_and_big_models\开源仓库-分析区\` 下） | 要撤的 | 段名 / order | 备注 |
|---|---|---|---|
| `dsh-zcode-ptc` | `src/team.js` 及 patch 行 `- id: zcode-ptc-team / name: 'dsh-zcode-ptc/team'` | `zcode-ptc:team` / -400 | 组建规则已由本包 `team:formation` 承接 |
| `dsh-zcode-ptc-team` | `src/brief.js` 及 patch 行 `- id: zcode-ptc-team-brief / name: 'dsh-zcode-ptc-team/brief'` | `zcode-ptc-team:brief` / -390 | 文本已并入本包 `team:brief`（取并集） |
| `dsh-zcode-team` | `src/brief.js` 及 patch 里对应行 | `zcode-team:brief` / -390 | 同上 |

**注意：**

* 三个预设的 `cordis.patch.yml` 都是 `scripts/make-preset.mjs` 生成的（文件头写明
  `GENERATED — do not hand-edit`），删行必须连同生成器与各自 `check-patch.mjs` 的断言一起改
  （其中一条断言是「顶层行 id 集合不变」）。`dsh-zcode-ptc-team` 的生成器复用
  `dsh-zcode-ptc` / `dsh-zcode` 的 render，不是独立一份。
* `dsh-zcode-team` 原本**没有**组建段，而它的 persona 与 `text/persona-delegation.md` 里写
  「上一节讲了团队怎么组建」——这是既存悬空引用；撤掉旧文本后由本包 `team:formation` 补上，
  persona 不用动。
* 撤完再跑一次行为探针，不能停在「两边都在」的中间态。

### 5.3 验收：行为探针

让 Lead 做一个能拆成两个独立 scope 的请求，然后 grep 会话日志：

```sh
# 修复前该词出现 0 次
grep -c spawn_teammate <session>.jsonl
```

---

## 6. 必须知道的平台事实（都是踩过的）

1. **补丁里的 `name:` 是断言，不是覆盖。** `cordis-plugin-include` 的 `applyEntryPatches` 里，
   name 与目标行的 name 不一致时只 `warn` 然后 `continue`（即跳过整条补丁）。
   所以无法用补丁把 `tool-agent-team` 改名成本包——只能是「禁用旧行 + 插入新行」，这是唯一解。
2. **未命中的补丁只 `warn` 不抛。** 顺序错时表现为：warn + 加载期工具重名崩溃（响亮、可定位）。
3. **`tool-agent-team` 是 profile 级顶行，不是 preset 行。** `apply()` 对每个
   `agentTeams.tryMembership(agent)` 有值的 Agent 挂一次作用域注册；
   `agent-team/src/roster.ts` 让**任何 root Agent 都解析成 lead**。这是「换一行 = 所有预设生效」的依据。
4. **`refreshContext()` 每请求重新求值已注册 context 的文本**，所以瀑布改写无效（见 §2）。
5. **`required` context 不能被抑制**；装配后条目里也没有 `required` 字段可断言。
6. **同一层内同名 section/context 直接抛**（`NamedEntries.insert`）；跨层时近的遮蔽远的。
7. **当前 desktop profile 的 `dsh.profile.bundles` 里没有 `agent-team-profile`**，12 个 profile
   都没有列出，desktop 的 `node_modules` 里也没有这些包——但会话确实有 Team 工具。结论：那三行由
   应用侧注入，早于 profile bundles，所以「本包排末尾」满足顺序。此条仍需 `--dump-config` 实证。
8. **`personaPrefix` 走 SystemPrompt 的 config**，不要在根作用域再注册
   `deployment:persona-prefix`（会抛重名）。
9. **工具调用每次是新进程**；本机路径含中文，shell 命令里一律加引号；临时目录用
   `C:\Users\<user>\AppData\Local\Temp`，不要用 `/tmp` 或 `/dev/null`。
10. **PTC 模式坑**：直接问模型「你有什么工具」会得到错误答案，只能在 `run_code` 里行为探测。

---

## 7. 相关路径索引

| 用途 | 路径 |
|---|---|
| 上游 fork 源（sha256 写在 `src/upstream.js` 文件头） | `deepseek-harness/packages/experimental/tool-agent-team/src/index.ts` |
| 官方三行 patch | `deepseek-harness/packages/experimental/agent-team-profile/cordis.patch.yml` |
| Team 运行时（名册/任务板/投影，保持官方） | `deepseek-harness/packages/experimental/agent-team/src/`（`roster.ts` 是 lead 判定） |
| prompt 装配 | `deepseek-harness/packages/core/system-prompt/src/index.ts` |
| 每请求重求值 | `deepseek-harness/packages/core/agent-loop/src/agent.ts:411` |
| 作用域层重名规则 | `deepseek-harness/packages/core/scope/src/store.ts` |
| 补丁语义 | `node_modules/@deepseek-ai/cordis-plugin-include/lib/index.js` 的 `applyEntryPatches` |
| 运行中的 profile | `C:\Users\Administrator\.dsh\profiles\desktop\package.json`（`cordis.patch.yml:193` 有 `selectedDefault: zcode-ptc-team`） |
| 其它 profile | `C:\Users\Administrator\.dsh\profiles` 下的 web / headless / tui 等 |

---

## 8. 未决问题（按优先级）

1. ~~对账基准是检出目录，不是运行中的应用。~~ **已解决（2026-11-09）**：检出已切到 `dsh-v0.2.2-rc.1`，
   与应用端同版本；且 `tool-agent-team/src/index.ts` 在 0.2.1-rc.3 → 0.2.2-rc.1 之间零改动，
   生成文件头的 sha256 前后一致。应用侧若是同一 tag 的构建产物，工具契约就对得上。
   仍需一次行为确认（第 2 步之后的九个工具调通即算）。
2. **无法离线 boot 验证**（检出目录未安装依赖，跑不起 `dsh`）。第 2 步的验证只能在重启后做。
3. **`team:policy` 与上游逐字一致**：上游哪天改 policy 文案，「陈旧」闸门会提示重新生成，
   但需要人确认是否要保留上游改动。
4. 上游 `tool-agent-team` 的 identity Lead 分支值得提 issue/PR（本任务不改 dsh 源码）。
5. ~~两个预设生成器在 0.2.2-rc.1 上直接抛错。~~ **已修，且 0.2.2-rc.1 迁移已完成（2026-11-09）。**
   * 生成器：`dsh-zcode-ptc-team` / `dsh-zcode-team` 的 `DISABLED_ROWS` 删掉 `tool-subagent-list-agents`，
     同步三处 JSDoc 与 `dsh-zcode-team/scripts/check-patch.mjs` 的计数断言（六行 → 五行）。
   * 决定 A（继承 `applyPatch: false`）：等于 0.2.2 的默认值，`apply_patch` 工具依旧不启用，零行为变化。
   * 决定 B（不继承 plugin-manager 的条件禁用）：`dsh-zcode/scripts/make-preset.mjs` 新增 `FORCED_OFF_ROWS`
     与 `forceOffRows()`，在 render 里把 `tool-plugin-manager` 的 `disabled:` 钉回 `true`；
     `DISABLED_TOOL_NAMES` 补 `'tool-plugin-manager': ['plugin_manager']`，
     `verify-mount.mjs` 一并从期望名单里扣除，`doctor.mjs` 新增一条断言。
   * 决定 1（PTC 挂自己的插件）：`zcode-ptc` / `dsh-zcode-ptc`，手改的 `tool-executor-ptc` 已被生成器覆盖。
   * `dsh-zcode-ptc` 新增 `scripts/check-patch.mjs` 与 `npm run check`（此前它没有任何闸门）。
   * 四个产物全部重新生成，文件头统一为 `r66491b05e3` / `sha256: 3006cc37…`：
     `dsh-zcode`、`dsh-zcode-ptc`、`dsh-zcode-ptc-team`、`dsh-zcode-team` 的 `cordis.patch.yml`。
   * 闸门：ptc `check` 15/15、ptc-team 20/20、zcode-team 30/30、`dsh-zcode` doctor ALL PASS。
   * 遗留（**与本迁移无关**）：`dsh-zcode-ptc` 的 `unit-ptc` / `unit-toolorder` / `unit-lead` 仍旧红
     （4/8、3/7、2/6），已用换回旧补丁的方式验证过：换之前失败数一模一样，是这些用例需要活的
     `tools.presentAs` 运行时（本机 dsh 在 app.asar 内，拿不到），不是本次改动引入的。
   * 备份：`*.bak-before-022regen-20261109-1318/1322`、`*.bak-forced-off-20261109-1315/1316`、
     `*.bak-agent-team-0.2.2-20261109-1250/1253`、`scripts/check-patch.mjs.bak-*`。

---

## 9. 建议的接手顺序

1. `cd` 到包目录，跑 `npm run check && npm run unit`，确认 13/13（基线）。
2. 第 2 步可以直接开始，不必再做版本对账：检出与应用端都是 0.2.2-rc.1，fork 源零改动（§8.1 已解决）。
   今天对四个预设补丁的 0.2.2 迁移与这一步互相独立，不需要重跑任何生成器。
3. 第 2 步接线：`node scripts/wire-profile.mjs --profile desktop --apply`，再在 profile 的
   `node_modules` 下建 junction 指向源码目录，确认输出 `resolvable yes`。
4. 挑一个能重启应用的时机重启，跑 `--dump-config` 验证 + 行为探针。
5. 第 3 步：三个预设包删旧文本（连生成器与断言），再跑一次探针。
6. 收尾：把 `INSTALL.md` 的「装完之后」一节删掉，改成事实陈述。

> 本机 `AGENTS.md` 的 git 纪律：**未经用户明确点单不 push、不动 remote、不删分支**。
