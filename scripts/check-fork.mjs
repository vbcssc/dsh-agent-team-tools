#!/usr/bin/env node
/**
 * check-fork.mjs — prove src/upstream.js is what the generator would write from
 * the harness checkout, and that the tool contract it carries is the one the rest
 * of the system was built against.
 *
 * Two independent failures are checked, because they fail differently:
 *
 *   1. STALE. The checked-in file no longer matches render(). Either the checkout
 *      moved, or someone edited a generated line by hand. Both are fixed the same
 *      way — regenerate and review the diff — so the report says so.
 *
 *   2. DRIFT. The regenerated contract no longer equals EXPECTED_TOOLS. This is the
 *      failure that matters: the client roster panel reads the agentTeam projection,
 *      the preset delegation prose names these tools, and the Team runtime validates
 *      their arguments. An upstream release that renames wait_agent's timeout_ms,
 *      adds a tenth tool, or swaps an output schema must be a decision, not a silent
 *      pass. Regeneration feeds this check's input, so drift fails here until a human
 *      confirms the change and updates the map.
 *
 * The patch file gets its own assertions: it must disable the upstream row and
 * insert this package, which is the whole reason the bundle exists.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { GENERATED, ROOT, render } from './sync-fork.mjs'

/**
 * The tool contract this package is validated against.
 *
 * Keys are tool names; params are the top-level parameter keys the model fills, and
 * schema is the value schema handed to jsonOutput for the tool result. Update only
 * after confirming the client panel, the preset delegation prose, and src/prompts.js
 * still describe these tools correctly.
 */
const EXPECTED_TOOLS = {
  spawn_teammate: {
    params: [
      "name",
      "description",
      "prompt",
      "context"
    ],
    schema: "SPAWN_VALUE_SCHEMA"
  },
  send_message: {
    params: [
      "target",
      "message"
    ],
    schema: "SEND_VALUE_SCHEMA"
  },
  list_agents: {
    params: [],
    schema: "MEMBER_LIST_VALUE_SCHEMA"
  },
  wait_agent: {
    params: [
      "timeout_ms"
    ],
    schema: "WAIT_VALUE_SCHEMA"
  },
  interrupt_agent: {
    params: [
      "target"
    ],
    schema: "INTERRUPT_VALUE_SCHEMA"
  },
  team_task_create: {
    params: [
      "subject",
      "description",
      "blocked_by",
      "write_scopes"
    ],
    schema: "TASK_VIEW_SCHEMA"
  },
  team_task_list: {
    params: [
      "status",
      "owner",
      "ready",
      "cursor",
      "limit"
    ],
    schema: "TASK_LIST_VALUE_SCHEMA"
  },
  team_task_get: {
    params: [
      "task_id"
    ],
    schema: "TASK_VIEW_SCHEMA"
  },
  team_task_update: {
    params: [
      "task_id",
      "expected_revision",
      "action",
      "subject",
      "description",
      "blocked_by",
      "write_scopes",
      "owner"
    ],
    schema: "TASK_VIEW_SCHEMA"
  }
}

/** Row id the official bundle inserts; this patch neither mounts nor disables it. */
const UPSTREAM_ROW = 'tool-agent-team'

/** Row id the profile-level tool row carried before the row moved into the presets. */
const OWN_ROW = 'tool-agent-team-mode'

/** Collect failures instead of stopping at the first, so one run shows all of them. */
const failures = []

/**
 * Record one failure.
 * @param label - what was checked
 * @param detail - what was seen
 */
function fail(label, detail) {
  failures.push('FAIL ' + label + ' — ' + detail)
}

/**
 * Read the top-level keys of one tool's parameters object.
 *
 * Keys are read by walking brace depth rather than by indentation, because
 * interrupt_agent sits inside an if (config.interrupt) block one level deeper than
 * its siblings. Parameter objects carry no nested object of their own, so depth 1
 * sees exactly the keys the model fills.
 * @param block - the defineTool(...) source of one tool
 * @returns the parameter keys in declaration order
 */
function parameterKeys(block) {
  const at = block.indexOf('parameters: {')
  if (at < 0) return []
  const keys = []
  let depth = 0
  let previous = '{'
  for (let index = block.indexOf('{', at); index < block.length; index += 1) {
    const character = block[index]
    if (character === '{') {
      depth += 1
      previous = '{'
      continue
    }
    if (character === '}') {
      depth -= 1
      if (depth === 0) break
      previous = '}'
      continue
    }
    if (character === ',') {
      previous = ','
      continue
    }
    if (depth === 1 && /[A-Za-z_]/.test(character) && (previous === '{' || previous === ',')) {
      const key = /^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*/.exec(block.slice(index, index + 80))
      if (key !== null) {
        keys.push(key[1])
        index += key[0].length - 1
        previous = 'k'
        continue
      }
    }
    if (!/\s/.test(character)) previous = character
  }
  return keys
}

/**
 * Inventory the tool declarations in generated source.
 * @param text - generated module source
 * @returns tool name to parameter keys and output schema name
 */
function inventory(text) {
  const found = {}
  const pattern = /defineTool\(/g
  let match
  while ((match = pattern.exec(text)) !== null) {
    const open = text.indexOf('(', match.index)
    let depth = 0
    let end = -1
    for (let at = open; at < text.length; at += 1) {
      if (text[at] === '(') depth += 1
      else if (text[at] === ')') {
        depth -= 1
        if (depth === 0) {
          end = at
          break
        }
      }
    }
    const block = text.slice(open, end)
    const name = /name: '([a-z_]+)'/.exec(block)?.[1]
    if (name === undefined) continue
    found[name] = {
      params: parameterKeys(block),
      schema: /output: jsonOutput\(([A-Z_]+)\)/.exec(block)?.[1],
    }
  }
  return found
}

/**
 * Describe how two tool inventories differ.
 * @param actual - inventory read from the generated file
 * @returns one line per difference, empty when they agree
 */
function compare(actual) {
  const lines = []
  for (const name of Object.keys(EXPECTED_TOOLS)) {
    if (actual[name] === undefined) {
      lines.push(name + ': missing from the generated module')
      continue
    }
    const expected = EXPECTED_TOOLS[name]
    if (expected.params.join(',') !== actual[name].params.join(',')) {
      lines.push(name + ': params [' + actual[name].params.join(', ') + '], expected [' + expected.params.join(', ') + ']')
    }
    if (expected.schema !== actual[name].schema) {
      lines.push(name + ': output schema ' + actual[name].schema + ', expected ' + expected.schema)
    }
  }
  for (const name of Object.keys(actual)) {
    if (EXPECTED_TOOLS[name] === undefined) lines.push(name + ': not in EXPECTED_TOOLS')
  }
  return lines
}

/**
 * Check the whole package.
 * @returns the failure lines
 */
async function check() {
  const checkedIn = await readFile(GENERATED, 'utf8')
  const rendered = render()
  if (checkedIn !== rendered) {
    const at = [...checkedIn].findIndex((character, index) => character !== rendered[index])
    const line = checkedIn.slice(0, at).split('\n').length
    fail('generated module is current', 'src/upstream.js differs from render() at line ' + line + '; run npm run sync and review the diff')
  }

  const actual = inventory(rendered)
  const drift = compare(actual)
  if (drift.length > 0) {
    fail('tool contract is unchanged', '\n  ' + drift.join('\n  ') + '\n  Confirm the client panel and src/prompts.js still describe these tools, then update EXPECTED_TOOLS.')
  }

  if (!rendered.includes('export function policyText(')) fail('policy is generated', 'policyText is missing')
  if (rendered.includes('team:identity')) {
    fail('identity is owned here', 'the generated module carries an identity registration; src/prompts.js owns that text')
  }

  const patch = await readFile(join(ROOT, 'cordis.patch.yml'), 'utf8')
  // Only the process-level half lives here: the runtime and the panel. The tool row
  // belongs to each Team preset, which mounts it in the Agent's own scope.
  if (!new RegExp('^    - id: agent-team$', 'm').test(patch)) {
    fail('patch mounts the Team runtime', 'no - id: agent-team entry under insert:')
  }
  if (!new RegExp('^    - id: ui-agent-team$', 'm').test(patch)) {
    fail('patch mounts the roster panel', 'no - id: ui-agent-team entry under insert:')
  }
  if (new RegExp('^    - id: ' + OWN_ROW + '$', 'm').test(patch)) {
    fail('patch mounts no tool row', 'the tool row belongs to each Team preset, not to the profile')
  }
  if (/name: 'dsh-agent-team-tools'/.test(patch)) {
    fail('patch mounts no tool row', 'a profile-level row would reach every mode again')
  }
  if (/activePresets/.test(patch)) {
    fail('patch carries no preset list', 'scope comes from where the row is mounted')
  }
  if (new RegExp('^- id: ' + UPSTREAM_ROW + '$', 'm').test(patch)) {
    fail('patch disables no upstream row', 'the official tool row is never mounted, so it needs no disable')
  }

  return failures
}

const problems = await check()
if (problems.length === 0) {
  process.stdout.write('PASS ' + Object.keys(EXPECTED_TOOLS).length + ' tools match the recorded contract\n')
  process.stdout.write('PASS generated module is current\n')
  process.stdout.write('PASS patch mounts the Team runtime and panel, and no tool row\n')
} else {
  for (const line of problems) process.stdout.write(line + '\n')
  process.exitCode = 1
}
