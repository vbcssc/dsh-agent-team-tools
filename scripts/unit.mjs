#!/usr/bin/env node
/**
 * unit.mjs — the replaced row, tested at the two places the defect showed up.
 *
 * The reported failure was not "the prompt is wrong". It was: the Lead reads the
 * roster, finds one member, and plans the task solo. So the cases here assert
 * position and wording, not presence:
 *
 *   - the formation and briefing sections must render BEFORE the deployment
 *     persona, because a rule that arrives after the persona frames a plan already
 *     made and reads as a caveat;
 *   - the identity runtime context must name spawn_teammate as the operation that
 *     produces a roster, and must not describe list_agents as a lookup for
 *     teammates that already exist.
 *
 * Everything is asserted through a real system-prompt assembly, so what the test
 * sees is what the model would be sent. A test that inspects the registration
 * list instead would pass on text that never reaches a request.
 *
 * The gate cases exist for the same reason the sections do. `promptPresets` drops
 * the two brief sections and keeps the tools, because an Agent in a Team needs them
 * regardless. Scope is decided by where the row is mounted: a preset's child list
 * makes it that Agent's, and a profile-level mount must install nothing — the case
 * that keeps the nine tools out of every other mode.
 */

import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'

import * as Module from '../src/index.js'
import { BRIEF_SECTION, FORMATION_SECTION, IDENTITY_CONTEXT, POLICY_SECTION } from '../src/prompts.js'

/** The row's `apply`, mounted directly only where the case is about its load-time guard. */
const { apply } = Module

/** Resolve a package the way dsh-tools itself would. */
const fromTools = createRequire(createRequire(import.meta.url).resolve('@deepseek-ai/dsh-tools'))
const { createScope, scopeOf } = await import(pathToFileURL(fromTools.resolve('@deepseek-ai/dsh-scope')).href)

/** The persona every preset ships, mounted the way dsh-persona mounts it. */
const PERSONA = 'You are a coding agent working on software engineering tasks in this harness.'

/** The tool names the client panel, the presets, and the Team runtime depend on. */
const TEAM_TOOLS = [
  'spawn_teammate',
  'send_message',
  'list_agents',
  'wait_agent',
  'interrupt_agent',
  'team_task_create',
  'team_task_list',
  'team_task_get',
  'team_task_update',
]

let passed = 0
const failures = []

/**
 * Run one case and record it.
 * @param label - case name
 * @param body - assertions
 */
async function test(label, body) {
  try {
    await body()
    passed += 1
    process.stdout.write('PASS ' + label + '\n')
  } catch (error) {
    const line = 'FAIL ' + label + ' — ' + error.message.split('\n')[0]
    failures.push(line)
    process.stdout.write(line + '\n')
  }
}

/**
 * A stub Team runtime. Only membership is reached during assembly, because the
 * identity context is a provider that resolves the caller's role per request.
 * @param options - the role and name the caller resolves to
 * @returns the service object the row's load-time guard accepts
 */
function teamService({ role = 'lead', name = 'lead' } = {}) {
  const membership = { root: { id: 'root-session' }, id: 'team-1', role, name }
  const unused = () => { throw new Error('not reached during assembly') }
  return {
    membership: () => membership,
    tryMembership: () => membership,
    spawnTeammate: unused,
    sendMessage: unused,
    listMembers: unused,
    waitForChange: unused,
    interrupt: unused,
    createTask: unused,
    listTasks: unused,
    getTask: unused,
    updateTask: unused,
  }
}

/**
 * Mount one Agent's world: a persona at the deployment order, an Agent scope, and
 * this row applied to it.
 * @param options - preset name, Team role, and loader configuration
 * @returns the context, the assembled prompt, and the scope key
 */
async function harness({ preset, role = 'lead', name = 'lead', config = {}, suppressRuntimeContexts = false, optionalContext, mountAtRoot = false, siblingRevision = false } = {}) {
  const ctx = new Context()
  ctx.provide('agentTeams', teamService({ role, name }))
  // The persona arrives through the service's own config, the way a profile sets
  // `personaPrefix`; registering a second section under that name throws.
  await ctx.plugin(SystemPrompt, { personaPrefix: PERSONA })
  await ctx.plugin(Tools, {})
  // 0.2.2 refuses to assemble a tool list with no executor selected for the scope.
  await ctx.plugin(NativeToolExecutor, {})
  // A scope is created from inside a plugin so the extended context carries the
  // inject filter that lets install() reach systemPrompt and tools, exactly as the
  // agent factory's own scope does.
  // The preset revision comes first: `agent-preset-registry` mounts a preset's rows in a
  // scope of its own, once per revision, and every Agent using that preset binds a child
  // scope to it. Reproducing both levels is what makes this harness the mounting path.
  let presetScope
  await ctx.plugin(Object.assign((inner) => {
    presetScope = createScope(inner, { name: 'preset-revision' })
    if (optionalContext !== undefined) {
      inner.systemPrompt.context({ name: optionalContext, order: 900, text: 'control' })
    }
    if (suppressRuntimeContexts) inner.systemPrompt.suppressRuntimeContext()
  }, { inject: ['systemPrompt', 'tools'] }))
  const revisionKey = scopeOf(presetScope.ctx)
  const agentScope = createScope(presetScope.ctx, { name: 'agent-under-test' }, { parent: revisionKey })
  const key = scopeOf(agentScope.ctx)
  const agent = {
    id: 'session-under-test',
    ctx: agentScope.ctx,
    session: { header: preset === undefined ? {} : { agentPreset: preset } },
  }
  ctx.provide('agents', { list: () => [agent], get: () => undefined })
  // The loader mounts a row with `ctx.plugin`, which hands `apply` a forked context.
  // Mounting the module this way is what makes the scope check the real path;
  // `mountAtRoot` reproduces mounting it above every Agent, which must fail at load.
  await (mountAtRoot ? ctx : presetScope.ctx).plugin(Module, config)
  let siblingKey
  if (siblingRevision) {
    // A second preset revision, same package, different rows: its Agents are not ours.
    let other
    await ctx.plugin(Object.assign((inner) => { other = createScope(inner, { name: 'other-revision' }) },
      { inject: ['systemPrompt', 'tools'] }))
    const otherAgent = createScope(other.ctx, { name: 'other-agent' }, { parent: scopeOf(other.ctx) })
    siblingKey = scopeOf(otherAgent.ctx)
  }
  return { ctx, key, siblingKey, assembly: await ctx.get('systemPrompt').assemble({ scope: key }) }
}

/**
 * Rendered, non-empty section names in prompt order.
 * @param assembly - one assembled prompt
 * @returns section names, prompt order
 */
function order(assembly) {
  return assembly.sections.filter(section => section.text !== '').map(section => section.name)
}

/**
 * Find one tool schema in an assembled prompt.
 * @param assembly - one assembled prompt
 * @param tool - tool name
 * @returns the schema entry
 */
function tool(assembly, tool) {
  const found = assembly.tools.find(entry => entry.name === tool)
  assert.notEqual(found, undefined, tool + ' did not reach the model')
  return found
}

/**
 * Find one runtime context in an assembled prompt.
 * @param assembly - one assembled prompt
 * @param name - context name
 * @returns the context entry
 */
function context(assembly, name) {
  const found = assembly.contexts.find(entry => entry.name === name)
  assert.notEqual(found, undefined, name + ' did not reach the model')
  return found
}

await test('the nine Team tools reach the model', async () => {
  const { assembly } = await harness()
  const names = assembly.tools.map(entry => entry.name).filter(name => TEAM_TOOLS.includes(name))
  assert.deepEqual(names.sort(), [...TEAM_TOOLS].sort())
})

await test('spawn_teammate keeps the parameters the presets name', async () => {
  const { assembly } = await harness()
  const spawn = tool(assembly, 'spawn_teammate')
  assert.deepEqual(Object.keys(spawn.parameters.properties ?? {}), ['name', 'description', 'prompt', 'context'])
})

await test('formation and brief render before the persona', async () => {
  const { assembly } = await harness()
  const names = order(assembly)
  const formation = names.indexOf(FORMATION_SECTION)
  const brief = names.indexOf(BRIEF_SECTION)
  const persona = names.indexOf('deployment:persona-prefix')
  assert.notEqual(formation, -1, FORMATION_SECTION + ' did not render; got ' + names.join(', '))
  assert.notEqual(brief, -1, BRIEF_SECTION + ' did not render; got ' + names.join(', '))
  assert.notEqual(persona, -1, 'the persona did not render')
  assert.ok(formation < brief, 'formation must precede the brief; got ' + names.join(' > '))
  assert.ok(brief < persona, 'the brief must precede the persona; got ' + names.join(' > '))
})

await test('the policy section renders with the Team tools', async () => {
  const { assembly } = await harness()
  assert.notEqual(order(assembly).indexOf(POLICY_SECTION), -1, 'policy did not render')
})

await test('the Lead identity names the operation that creates a roster', async () => {
  const { assembly } = await harness()
  const identity = context(assembly, IDENTITY_CONTEXT)
  assert.match(identity.text, /spawn_teammate/, 'the Lead branch must name spawn_teammate')
  assert.doesNotMatch(identity.text, /find your teammates/i, 'the empty-roster reading must be gone')
  assert.match(identity.text, /normal starting state/, 'the one-row roster must be described as the start, not a limit')
})

await test('the identity context cannot be suppressed away', async () => {
  const { assembly } = await harness({
    suppressRuntimeContexts: true,
    optionalContext: 'agent-under-test:control',
  })
  assert.equal(
    assembly.contexts.some(entry => entry.name === 'agent-under-test:control'),
    false,
    'the control context must be suppressed, or this case proves nothing',
  )
  assert.match(
    context(assembly, IDENTITY_CONTEXT).text,
    /spawn_teammate/,
    'the Team identity is required and must survive runtime-context suppression',
  )
})

await test('both identities say a member can message a lateral peer', async () => {
  // The failure this guards: the identity text named only the Lead as a destination, so a
  // teammate read "report to your Lead" as "report only to your Lead" and two members
  // working coupled pieces relayed every fact through the Lead instead of settling it.
  const lead = context((await harness()).assembly, IDENTITY_CONTEXT)
  assert.match(lead.text, /To message another teammate/, 'the Lead branch must name the lateral channel')
  const peer = context((await harness({ role: 'teammate', name: 'worker-a' })).assembly, IDENTITY_CONTEXT)
  assert.match(peer.text, /To message another teammate/, 'the teammate branch must name the lateral channel')
  assert.match(peer.text, /not only your Lead/, 'and must not read as Lead-only')
  assert.match(peer.text, /list_agents/, 'a teammate needs the operation that supplies the names')
})

await test('the teammate identity points at the Lead', async () => {
  const { assembly } = await harness({ role: 'teammate', name: 'worker-a' })
  const identity = context(assembly, IDENTITY_CONTEXT)
  assert.match(identity.text, /teammate "worker-a"/)
  assert.match(identity.text, /target: "lead"/)
  assert.doesNotMatch(identity.text, /spawn_teammate/, 'a teammate cannot spawn members')
})

await test('promptPresets filters the sections and never the tools', async () => {
  const { assembly } = await harness({ preset: 'standard', config: { promptPresets: ['zcode-team'] } })
  const names = order(assembly)
  assert.equal(names.indexOf(FORMATION_SECTION), -1, 'formation must be gated off for this preset')
  assert.equal(names.indexOf(BRIEF_SECTION), -1, 'the brief must be gated off for this preset')
  assert.notEqual(names.indexOf(POLICY_SECTION), -1, 'policy is the runtime fact and stays')
  const tools = assembly.tools.map(entry => entry.name).filter(name => TEAM_TOOLS.includes(name))
  assert.equal(tools.length, TEAM_TOOLS.length, 'gating prompts must not remove tools')
})

await test('a listed preset keeps the sections', async () => {
  const { assembly } = await harness({ preset: 'zcode-team', config: { promptPresets: ['zcode-team'] } })
  const names = order(assembly)
  assert.notEqual(names.indexOf(FORMATION_SECTION), -1, 'a listed preset must render formation')
  assert.notEqual(names.indexOf(BRIEF_SECTION), -1, 'a listed preset must render the brief')
})

await test('a teammate with no preset of its own keeps the sections', async () => {
  const { assembly } = await harness({ role: 'teammate', name: 'worker-a', config: { promptPresets: ['zcode-team'] } })
  const names = order(assembly)
  assert.notEqual(names.indexOf(FORMATION_SECTION), -1, 'an unresolved preset must be served, not skipped')
  assert.notEqual(names.indexOf(BRIEF_SECTION), -1, 'an unresolved preset must be served, not skipped')
})

await test('an Agent bound to another preset revision is not served', async () => {
  const { ctx, siblingKey } = await harness({ siblingRevision: true })
  assert.ok(siblingKey !== undefined, 'the sibling revision must have a scope key')
  const assembly = await ctx.get('systemPrompt').assemble({ scope: siblingKey })
  const tools = assembly.tools.map(entry => entry.name).filter(name => TEAM_TOOLS.includes(name))
  assert.equal(tools.length, 0, 'another preset revision must not inherit these tools')
  assert.equal(order(assembly).indexOf(POLICY_SECTION), -1, 'nor the Team policy')
})

await test('a row mounted above every Agent fails at load', async () => {
  await assert.rejects(
    harness({ mountAtRoot: true }),
    /mounted outside an Agent scope/,
    'a profile-level mount would reach every Agent, so it must not load quietly',
  )
})

await test('interrupt: false drops the tool and its policy sentence', async () => {
  const { assembly } = await harness({ config: { interrupt: false } })
  const names = assembly.tools.map(entry => entry.name)
  assert.equal(names.includes('interrupt_agent'), false, 'interrupt_agent must not be registered')
  assert.equal(names.filter(name => TEAM_TOOLS.includes(name)).length, TEAM_TOOLS.length - 1)
  const policy = assembly.sections.find(section => section.name === POLICY_SECTION)
  assert.doesNotMatch(policy.text, /interrupt_agent/, 'the policy must not name a tool the model cannot call')
})

await test('a Team runtime missing a method fails at load, naming it', async () => {
  const ctx = new Context()
  ctx.provide('agentTeams', { membership: () => undefined, tryMembership: () => undefined })
  ctx.provide('agents', { list: () => [], get: () => undefined })
  assert.throws(() => apply(ctx, {}), /missing spawnTeammate, sendMessage, listMembers, waitForChange, interrupt, createTask, listTasks, getTask, updateTask/)
})

await test('the module declares what a preset row mounts', async () => {
  // A preset's plugin list imports this module and hands the namespace to the loader,
  // so the export names, the Config schema, and the inject list are the mounting
  // contract. Mounting it here is covered above, inside an Agent scope.
  assert.equal(Module.name, 'agent-team-tools')
  assert.equal(typeof Module.apply, 'function')
  assert.deepEqual(Module.inject, ['agents', 'agentTeams', 'tools', 'systemPrompt'])
  const parsed = Module.Config({})
  assert.equal(parsed.interrupt, true)
  assert.equal(parsed.freshProvider, 'spawn')
  assert.equal(parsed.forkProvider, 'fork')
})

process.stdout.write('\n' + passed + ' passed, ' + failures.length + ' failed\n')
if (failures.length > 0) process.exitCode = 1
