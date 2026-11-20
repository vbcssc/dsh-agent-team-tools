/**
 * The prompt half of the Team row this package replaces.
 *
 * ## Why this file exists
 *
 * Upstream delivers `team:identity` as a runtime context whose Lead branch reads
 * "Use list_agents({}) to find your teammates and their names." The roster starts
 * with the Lead alone, so that sentence describes an empty list, and a Lead that
 * reads it concludes it has no teammates and plans the task solo — the formation
 * rule further up the prompt never gets a chance to apply, because the roster
 * sentence is the last thing it reads before the task. The Lead branch here names
 * `spawn_teammate` as the operation that produces a roster instead of describing
 * a lookup that returns one row.
 *
 * ## One home per fact
 *
 * Three things are stated here and nowhere else:
 *
 *   - `team:identity` (runtime context, per request): who you are and what the
 *     roster currently is. Short, because it is re-read every request and because
 *     it is delivered after the system prompt.
 *   - `team:formation` (section, before the persona): when and how to create a
 *     member. It no longer restates the empty-roster fact; the identity context
 *     owns that.
 *   - `team:brief` (section, after formation): what a teammate's `prompt` must
 *     contain and how the channel is used in both directions.
 *
 * The preset bundles carry no Team text at all: this package is mounted once per
 * profile, so every preset in that profile inherits one copy of these facts.
 */

/** Section that carries the Team runtime policy; the name upstream also uses. */
export const POLICY_SECTION = 'team:policy'

/** Runtime context that carries the caller's Team identity; upstream's name. */
export const IDENTITY_CONTEXT = 'team:identity'

/** Section that states when and how to create a member. */
export const FORMATION_SECTION = 'team:formation'

/** Section that states what a teammate's prompt must contain. */
export const BRIEF_SECTION = 'team:brief'

/**
 * Formation renders this far before the deployment persona prefix (order 0).
 * Position is part of the fix: a rule the Lead reads before its persona frames
 * the plan, and the same rule read after it is a caveat on a plan already made.
 */
export const FORMATION_ORDER = -400

/** The brief follows formation, still before the persona. */
export const BRIEF_ORDER = -390

/**
 * The identity runtime context.
 *
 * It is a provider, not a constant, because the Team role of one Agent is durable
 * state that `agentTeams.membership()` resolves per request. `system-prompt`
 * re-resolves a registered context provider on every attempt, so a waterfall that
 * rewrites this text is silently discarded — which is why this package replaces
 * the row instead of correcting it.
 * @param role - the caller's Team role
 * @param name - the caller's model-facing member name
 * @returns the identity text for that role
 */
export function identityText(role, name) {
  if (role !== 'lead') {
    return `You are teammate "${name}".
Your Team Lead is named "lead".
To message your Team Lead, use send_message({ target: "lead", message: "..." }).
To message another teammate — not only your Lead — use send_message({ target: "<teammate name>", message: "..." }); list_agents({}) gives their names.`
  }
  return `You are the Team Lead named "lead".
\`list_agents({})\` reports the roster. It starts with you alone, and one row is the normal starting state rather than a limit. Teammates exist only after you create them with \`spawn_teammate({ name, description, prompt, context })\`.
To message another teammate, use send_message({ target: "<teammate name>", message: "..." }). A message between two members directly is cheaper than routing it through you.`
}

/** When and how a Lead creates a member. */
export const FORMATION_TEXT = `Team formation: when the request touches two or more scopes that can be done independently, give at least one of them to a member you create with \`spawn_teammate({ name, description, prompt, context })\`. Pass a lower-kebab-case \`name\`, a one-line \`description\`, and a \`prompt\` that states the task completely, because a \`fresh\` teammate begins with no history from this conversation; prefer \`context: "fresh"\` and use \`"fork"\` only when it needs your completed turns. While members work, take a different scope yourself, steer them with \`send_message\`, and use \`wait_agent\` when your next step depends on their result. A single indivisible step is the one case you do alone.`

/** What a teammate's prompt must contain, and how the channel is used. */
export const BRIEF_TEXT = `Briefing a teammate: a \`fresh\` teammate starts with no history from this conversation, so its \`prompt\` is the entire specification. Four parts are not optional.

1. The goal and the exact paths, stated concretely enough that the teammate never has to guess which file or which behavior you mean.
2. The acceptance condition — what has to be true for the result to be usable, stated so the teammate can check it itself rather than waiting for you to.
3. The constraints. A teammate inherits your tool set, so it can write, run commands, and take network actions unless you say otherwise. Name anything it must not touch or must not do; a constraint you leave out does not exist for the teammate.
4. The reporting cadence. Tell it explicitly to message you the moment it finds something that changes what you should do next, and not to hold it for the final summary. Left unsaid, the default is a single report at the end.

Add its write scope. The team shares one working directory and one filesystem, so edits are visible to everyone the instant they land, and two members editing one file interleave silently instead of conflicting loudly. Give disjoint scopes, record them on its shared task, and use \`blocked_by\` when one piece must land before another starts.

Reporting as it goes is what the channel is for, in both directions. A member that hits a stale path, an assumption in its brief that does not hold, or a constraint nobody mentioned can only change the other side's plan while that side still has work left to change; saved for the end, the same fact arrives after it has been built on, and after every remaining file has repeated the same mistake. So report early yourself and ask for the same: what was found, how it changes the plan, what happens next. This holds in both directions — the Lead steers a teammate the moment a premise moves, and a teammate tells the Lead the moment it learns something that makes the remaining work different, rather than waiting for its result to be finished. A mid-task message is not a result and does not end the sender's turn, so neither direction costs a run. What it must not be is a progress report: a message that says work is continuing, without saying what was found or what changes, spends a step boundary to say nothing.

Route by what a teammate already knows, not by task label. A teammate keeps its whole session, and \`send_message\` resumes that session after it goes idle, so a follow-up to the one that already read the code beats a fresh member that has to read it again.

A teammate may also go sideways. Two members whose pieces meet settle the shared decision
between them directly with \`send_message\`, and each states the outcome to the Lead —
rather than asking the Lead to relay it, which spends steps to move one fact the two of them
already know. Say so in the brief: a teammate that reads "report to your Lead" as "report only
to your Lead" stops at the boundary and the coupling goes unresolved.`