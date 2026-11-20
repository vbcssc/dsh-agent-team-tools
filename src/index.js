/**
 * `dsh-agent-team-tools` — the Agent Team tool row, with a roster sentence the
 * Lead can act on.
 *
 * ## What it is
 *
 * One package, two halves:
 *
 *   - as a bundle, `cordis.patch.yml` inserts the profile-level Team runtime
 *     (`agent-team`) and the official roster panel (`ui-agent-team`), and nothing
 *     else — the official `tool-agent-team` row is never mounted;
 *   - as a library, this module is the tool row that a Team preset mounts from its
 *     own child list, beside the delegation rows it gates off.
 *
 * The split follows the two scopes: the runtime is a process-level service every
 * scope has to inherit, while the tools belong to one preset. Mounting the runtime
 * from a preset would give every Agent its own roster.
 *
 * ## Why the whole row, and not a correction beside it
 *
 * Upstream delivers its identity line through `systemPrompt.context()` with
 * `required: true`. Three plugin-only alternatives were tried and each is closed
 * by the platform, not by preference:
 *
 *   - Deleting or suppressing it: `required` contexts are re-added after
 *     `suppressRuntimeContext()`.
 *   - Rewriting it from a `system-prompt/assemble` waterfall: `agent-loop` calls
 *     `refreshContext()` inside the per-attempt retry loop, which re-resolves a
 *     registered context's text from its provider, so the rewrite is discarded.
 *     It looks correct in an `assemble()`-only test and fails in production.
 *   - Shadowing it with a same-named entry: a duplicate name inside one scope layer
 *     throws, and the official row registers into the nearer Agent scope.
 *
 * Owning that text means owning the row.
 *
 * ## Which Agent it serves
 *
 * The row is mounted from a preset's child list, so it serves the Agents of that preset
 * revision and no others: `agent-preset-registry` mounts the rows once per revision in a
 * scope of its own (`agent-preset-registry/src/index.ts:121`), binds every Agent using
 * the preset to that scope as a child (`bindScopeParent`), and routes `agent/created`
 * up the chain — so this row hears exactly those Agents. Ownership is decided by
 * `scopeChainOf(scopeOf(agent.ctx)).includes(scopeOf(ctx))`: a plugin context is a fork
 * of its mounting context, so the tag is inherited while identity is not.
 *
 * A preset that does not mount the row keeps its own `send_message`, `interrupt_agent`,
 * and `list_agents` rows without a name collision. Mounted above every Agent,
 * `scopeOf(ctx)` is undefined and the row fails at load rather than reaching every mode.
 *
 * A teammate inherits its Lead's preset (`subagent/src/child-agent.ts`:
 * `selectedPreset ?? composedPreset(parent)`, and the roster's spawn request selects
 * none), so it mounts the same row in its own scope and the runtime resolves both as
 * members of one team. An Agent with no preset at all is served too.
 *
 * `promptPresets` is the only remaining filter: it drops the two brief sections and
 * keeps the tools, because an Agent in a Team needs them.
 *
 * ## What must not drift
 *
 * The nine tools, their parameters, descriptions, and output schemas come from
 * `src/upstream.js`, generated from the harness checkout by `npm run sync` and
 * verified by `npm run check`. The client roster panel reads the `agentTeam`
 * projection rather than tool names, so it keeps working as long as the tool
 * results stay compatible; the contract check is what keeps them so.
 */

import z from '@deepseek-ai/schemastery'
import { scopeChainOf, scopeOf } from '@deepseek-ai/dsh-scope'

import { BRIEF_ORDER, BRIEF_SECTION, BRIEF_TEXT, FORMATION_ORDER, FORMATION_SECTION, FORMATION_TEXT, IDENTITY_CONTEXT, POLICY_SECTION, identityText } from './prompts.js'
import { policyText, registerTools } from './upstream.js'

/** Cordis plugin name. */
export const name = 'agent-team-tools'

/** The Team runtime service and the two registries this row contributes to. */
export const inject = ['agents', 'agentTeams', 'tools', 'systemPrompt']

/**
 * Methods this row calls on `agentTeams`.
 *
 * `@deepseek-ai/dsh-experimental-agent-team` is pre-stable, so a release can rename
 * one of these. Checking them at load turns that into one named error naming the
 * regeneration step, instead of a `not a function` thrown from inside a tool call
 * the model already made.
 */
const REQUIRED_TEAM_METHODS = [
  'membership',
  'tryMembership',
  'spawnTeammate',
  'sendMessage',
  'listMembers',
  'waitForChange',
  'interrupt',
  'createTask',
  'listTasks',
  'getTask',
  'updateTask',
]

/** Loader schema for the Team tool row. */
export const Config = z.object({
  interrupt: z.boolean().default(true).description(
    'Register `interrupt_agent` and its policy sentence. False leaves the domain API available without the tool.',
  ),
  freshProvider: z.string().default('spawn').description(
    'Continuable-subagent provider used for `context: "fresh"` teammates.',
  ),
  forkProvider: z.string().default('fork').description(
    'Continuable-subagent provider used for `context: "fork"` teammates.',
  ),
  promptPresets: z.array(z.string()).description(
    'Presets that receive the formation and briefing sections. Omit to give them to every preset in the profile. '
    + 'The tools themselves are never filtered: an Agent in a Team needs them.',
  ),
})

/**
 * Fail loud when the Team runtime this row was written against is not the one
 * mounted beside it.
 * @param service - the injected `agentTeams` service
 */
function assertTeamRuntime(service) {
  const missing = REQUIRED_TEAM_METHODS.filter(method => typeof service[method] !== 'function')
  if (missing.length === 0) return
  throw new Error(
    `agent-team-tools: the mounted agentTeams service is missing ${missing.join(', ')}. `
    + 'It comes from @deepseek-ai/dsh-experimental-agent-team, whose API is pre-stable. '
    + 'Regenerate this package against the installed harness (npm run sync), review the diff, '
    + 'then run npm run check.',
  )
}

/**
 * Install this row's contributions into one Agent scope.
 * @param agent - the Agent whose Team membership was resolved
 * @param ctx - the plugin context carrying the `agentTeams` service
 * @param config - resolved configuration
 * @param presets - presets that receive the prompt sections, or undefined for all
 * @returns the disposer for every registration made here
 */
function install(agent, ctx, config, presets) {
  const scoped = agent.ctx
  const disposers = []
  const register = (disposer) => { disposers.push(disposer) }
  try {
    register(scoped.systemPrompt.section({
      name: POLICY_SECTION,
      order: scoped.systemPrompt.getSectionOrder('TEAM_POLICY'),
      text: policyText(config.interrupt),
    }))
    register(scoped.systemPrompt.context({
      name: IDENTITY_CONTEXT,
      order: scoped.systemPrompt.getContextOrder('TEAM_IDENTITY'),
      required: true,
      text: () => {
        const { role, name } = ctx.agentTeams.membership(agent)
        return identityText(role, name)
      },
    }))
    // A teammate inherits its Lead's preset, and a preset-less Agent is served too:
    // the briefing rules apply to both.
    const preset = agent.session.header.agentPreset
    if (presets === undefined || preset === undefined || presets.has(preset)) {
      register(scoped.systemPrompt.section({
        name: FORMATION_SECTION,
        order: FORMATION_ORDER,
        text: FORMATION_TEXT,
      }))
      register(scoped.systemPrompt.section({
        name: BRIEF_SECTION,
        order: BRIEF_ORDER,
        text: BRIEF_TEXT,
      }))
    }
    register(registerTools(scoped, ctx, config))
  } catch (error) {
    for (const dispose of disposers.reverse()) void dispose()
    throw error
  }
  return () => {
    for (const dispose of disposers.reverse()) void dispose()
  }
}

/**
 * Mount the row for the one Agent whose scope mounted it.
 * @param ctx - the plugin context, a fork of the Agent scope that mounted this row
 * @param config - loader configuration
 * @throws when mounted outside an Agent scope, which would serve every Agent
 */
export function apply(ctx, config = {}) {
  assertTeamRuntime(ctx.agentTeams)
  const resolved = {
    interrupt: config.interrupt ?? true,
    freshProvider: config.freshProvider ?? 'spawn',
    forkProvider: config.forkProvider ?? 'fork',
  }
  const presets = config.promptPresets === undefined || config.promptPresets.length === 0
    ? undefined
    : new Set(config.promptPresets)
  // `agent-preset-registry` mounts a preset's rows once per preset revision, in a scope
  // of its own, and every Agent using that preset binds a child scope to it. So the row
  // owns a scope, not an Agent: an Agent belongs to it when its scope chain runs through
  // this one. A plugin context is a fork of its mounting context, so object identity is
  // never the test; the tag survives the fork, and no tag means the row was mounted above
  // every Agent.
  const scope = scopeOf(ctx)
  if (scope === undefined) {
    throw new Error(
      'agent-team-tools: mounted outside an Agent scope, which would serve every Agent in the profile. '
      + 'Mount this row from a Team preset\'s plugin list instead of from a profile-level row.',
    )
  }
  const installed = new Map()
  const maybeInstall = (agent) => {
    if (installed.has(agent)) return
    const key = scopeOf(agent.ctx)
    if (key === undefined || !scopeChainOf(key).includes(scope)) return
    if (ctx.agentTeams.tryMembership(agent) === undefined) return
    installed.set(agent, install(agent, ctx, resolved, presets))
  }
  for (const agent of ctx.agents.list()) maybeInstall(agent)
  ctx.on('agent/created', ({ agent }) => { maybeInstall(agent) })
  ctx.on('agent/disposed', ({ agent }) => {
    installed.get(agent)?.()
    installed.delete(agent)
  })
  ctx.effect(() => () => {
    for (const dispose of installed.values()) dispose()
    installed.clear()
  }, 'agent-team-tools.scopedTools()')
}
