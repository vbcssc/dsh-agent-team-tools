#!/usr/bin/env node
/**
 * sync-fork.mjs — the ONLY writer of `src/upstream.js`.
 *
 * That file is upstream's `tool-agent-team` minus the parts this package owns:
 * the nine tool declarations, their value schemas, the JSON renderer, and the
 * `team:policy` text. Everything else in the upstream plugin — the identity
 * runtime context, the install/applied wiring — is written here by hand, because
 * `team:identity` is the reason this package exists.
 *
 * ## Why generated rather than copied
 *
 * The tool contract (names, parameter keys, descriptions, output schemas) is what
 * the model sees in the PTC SDK block, what the client cards render, and what the
 * Team runtime's own arguments are. Hand-maintaining a copy drifts silently the
 * moment upstream adds a tool. Generating it from the checkout means an upstream
 * change is a regenerated file plus its diff, and `npm run check` fails until
 * that regeneration happens.
 *
 * ## The transformations, exhaustively
 *
 * Upstream is TypeScript; this package is plain ESM JavaScript. Only four
 * mechanical rewrites are applied, and each one is asserted to have matched:
 *
 *   1. `as const` is dropped from the value schemas (JS has no such assertion).
 *   2. Type annotations are dropped from four fixed signatures — `teamPolicy`,
 *      `modelMember`, `jsonOutput`, `callingAgent` — plus the one annotated
 *      `const ACTIVE_WAIT_STATUSES`.
 *   3. `TeamTaskId(...)` is dropped to its argument. It is a compile-time brand
 *      (`packages/experimental/agent-team/src/types.ts`: `return id as TeamTaskId`),
 *      so the runtime value upstream passes is already the plain string, and the
 *      package it is imported from is not resolvable from a profile plugin.
 *   4. `teamPolicy` is renamed `policyText` so this package's own prompts cannot
 *      be mistaken for it.
 *
 * No other line of the extracted regions is touched. That is the property
 * `check-fork.mjs` re-proves on every run.
 */

import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Repository root of this package. */
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * Checkout of the harness whose `tool-agent-team` is the fork source.
 * Override with `DSH_HARNESS` when the checkout moves.
 */
export const UPSTREAM = process.env.DSH_HARNESS
  ?? 'D:/docker_and_big_models/开源仓库-分析区/deepseek-harness'

/** The one upstream file this package forks. */
export const SOURCE = join(UPSTREAM, 'packages', 'experimental', 'tool-agent-team', 'src', 'index.ts')

/** Where the generated half lives. */
export const GENERATED = join(ROOT, 'src', 'upstream.js')

/**
 * Slice between two markers, both required.
 * @param text - source text
 * @param from - marker that starts the slice
 * @param to - marker that ends it, excluded
 * @param label - diagnostic name for the region
 * @returns the slice
 */
function region(text, from, to, label) {
  const start = text.indexOf(from)
  const end = text.indexOf(to, start + from.length)
  if (start < 0) throw new Error(`upstream no longer contains the start of ${label}: ${from}`)
  if (end < 0) throw new Error(`upstream no longer contains the end of ${label}: ${to}`)
  return text.slice(start, end)
}

/**
 * Apply one required rewrite and fail when it no longer matches.
 * @param text - source text
 * @param pattern - literal or regular expression to replace
 * @param replacement - replacement text
 * @param label - diagnostic name for the rewrite
 * @returns the rewritten text
 */
function rewrite(text, pattern, replacement, label) {
  // String patterns are literal substitutions and may occur more than once;
  // a regular expression replaces every match through its own flags.
  const next = typeof pattern === 'string'
    ? text.replaceAll(pattern, replacement)
    : text.replace(pattern, replacement)
  if (next === text) throw new Error(`upstream rewrite no longer matches: ${label}`)
  return next
}

/**
 * Build the generated module from the upstream source.
 * @returns the module text
 */
export function render() {
  const source = readFileSync(SOURCE, 'utf8')
  const hash = createHash('sha256').update(source).digest('hex')

  const policy = rewrite(
    region(source, 'function teamPolicy(', 'const ACTIVE_WAIT_STATUSES', 'policy'),
    'function teamPolicy(interrupt: boolean): string {',
    'export function policyText(interrupt) {',
    'policy signature',
  )

  let helpers = region(source, 'const ACTIVE_WAIT_STATUSES', '/** Register the complete Team tool set', 'helpers')
  helpers = helpers.replaceAll(' as const', '')
  helpers = rewrite(
    helpers,
    "const ACTIVE_WAIT_STATUSES: ReadonlySet<TeamMemberView['status']> = ",
    'const ACTIVE_WAIT_STATUSES = ',
    'ACTIVE_WAIT_STATUSES annotation',
  )
  helpers = rewrite(
    helpers,
    'function modelMember(member: TeamMemberView): InferValue<typeof MEMBER_VIEW_SCHEMA> {',
    'function modelMember(member) {',
    'modelMember signature',
  )
  helpers = rewrite(
    helpers,
    /function jsonOutput<const S extends ValueSchemaSpec>\(schema: S\): \{\n {2}schema: S\n {2}render: \(args: unknown, value: InferValue<S>\) => \[\{ type: 'text'; text: string \}\]\n\} \{/,
    'function jsonOutput(schema) {',
    'jsonOutput signature',
  )
  helpers = rewrite(
    helpers,
    '(_args: unknown, value: InferValue<S>)',
    '(_args, value)',
    'jsonOutput render signature',
  )
  helpers = rewrite(
    helpers,
    'function callingAgent(agent: Agent | undefined, toolName: string): Agent {',
    'function callingAgent(agent, toolName) {',
    'callingAgent signature',
  )
  if (helpers.includes(' as const')) throw new Error('a schema still carries `as const`; the strip above missed it')

  let tools = region(
    source,
    '    register(scoped.tools.register(defineTool({',
    '  } catch (error: unknown) {',
    'tool declarations',
  )
  // Tool bodies carry literal `as const` assertions too (the wait shortcut).
  tools = tools.replaceAll(' as const', '')
  tools = rewrite(tools, 'TeamTaskId(args.task_id)', 'args.task_id', 'TeamTaskId(task id)')
  tools = rewrite(tools, 'args.blocked_by.map(TeamTaskId)', 'args.blocked_by', 'TeamTaskId(blockers)')
  if (tools.includes('TeamTaskId')) throw new Error('the TeamTaskId import is still referenced; it is not resolvable from a profile plugin')

  return `/**
 * GENERATED — do not hand-edit. The only writer is \`scripts/sync-fork.mjs\`.
 *
 * Source: \`${SOURCE}\`
 * sha256: \`${hash}\`
 *
 * This module is upstream's tool half and policy text, mechanically rewritten
 * for plain ESM as documented in the generator. The identity runtime context is
 * deliberately absent: \`src/prompts.js\` owns it.
 */

import { defineTool } from '@deepseek-ai/dsh-tools'

${policy.trimEnd()}

${helpers.trimEnd()}

/**
 * Register the nine Team tools in one Agent scope.
 *
 * The body is upstream's, so the model-facing contract cannot drift from the
 * runtime that backs it. Callers own the surrounding plugin lifetime.
 * @param scoped - the Agent-scoped context to register into
 * @param ctx - the plugin context carrying the \`agentTeams\` service
 * @param config - resolved routing configuration
 * @returns the disposer for every registration made here
 */
export function registerTools(scoped, ctx, config) {
  const disposers = []
  const register = (disposer) => { disposers.push(disposer) }
  try {
${tools.trimEnd()}
  } catch (error) {
    for (const dispose of disposers.reverse()) void dispose()
    throw error
  }
  return () => {
    for (const dispose of disposers.reverse()) void dispose()
  }
}
`
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(import.meta.filename)
if (isMain) {
  const text = render()
  writeFileSync(GENERATED, text)
  process.stdout.write(`wrote ${GENERATED}\n`)
}
