#!/usr/bin/env node
/**
 * wire-profile.mjs — put this bundle into one profile's dependency list and
 * bundle order, without guessing.
 *
 * The two edits are the whole installation, and both have an order:
 *
 *   1. dependencies: "dsh-agent-team-tools": "link:<this package>". A profile
 *      resolves bundle names through its own node_modules, so the link is what
 *      makes the name resolvable at all.
 *   2. dsh.profile.bundles: append this bundle. Order does not matter — the patch
 *      inserts rows and disables nothing, so there is no other layer to see first.
 *      The bundle supplies the Team runtime (`agent-team`), the roster panel, and a
 *      tool row scoped by `activePresets`, so only the named presets change.
 *
 * Dry run is the default. Nothing is written without --apply, and an apply
 * always leaves a timestamped backup beside the file.
 *
 *   node scripts/wire-profile.mjs --profile desktop
 *   node scripts/wire-profile.mjs --profile desktop --apply
 */

import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** This package's name, as the profile must resolve it. */
const PACKAGE = 'dsh-agent-team-tools'

/** Repository root of this package. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** Default harness home holding the profiles. */
const DEFAULT_HOME = 'C:/Users/Administrator/.dsh'

/**
 * Parse the command line.
 * @param argv - process arguments after the script name
 * @returns the profile name, home directory, and whether to write
 */
function parse(argv) {
  const options = { profile: undefined, home: DEFAULT_HOME, apply: false }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--apply') options.apply = true
    else if (argument === '--profile') options.profile = argv[++index]
    else if (argument === '--dsh-home') options.home = argv[++index]
    else throw new Error('unknown argument: ' + argument)
  }
  if (options.profile === undefined) throw new Error('--profile <name> is required')
  return options
}

/**
 * Wire one profile.
 * @param options - parsed command line
 */
async function wire(options) {
  const directory = join(options.home, 'profiles', options.profile)
  const file = join(directory, 'package.json')
  if (!existsSync(file)) throw new Error('no profile package.json at ' + file)
  const manifest = JSON.parse(await readFile(file, 'utf8'))
  manifest.dependencies ??= {}
  manifest.dsh ??= {}
  manifest.dsh.profile ??= {}
  const bundles = manifest.dsh.profile.bundles ?? (manifest.dsh.profile.bundles = [])

  const link = 'link:' + ROOT.replaceAll('\\', '/')
  const dependencyChanged = manifest.dependencies[PACKAGE] !== link
  manifest.dependencies[PACKAGE] = link
  const withoutSelf = bundles.filter(entry => entry !== PACKAGE)
  const orderChanged = withoutSelf.length !== bundles.length || bundles.at(-1) !== PACKAGE
  manifest.dsh.profile.bundles = [...withoutSelf, PACKAGE]

  const resolved = existsSync(join(directory, 'node_modules', PACKAGE));
  process.stdout.write('profile   ' + directory + '\n')
  process.stdout.write('dependency  ' + (dependencyChanged ? 'set' : 'already set') + ' -> ' + link + '\n')
  process.stdout.write('bundle      ' + (orderChanged ? 'appended last' : 'already last') + '\n')
  process.stdout.write('resolvable  ' + (resolved ? 'yes' : 'NO — run the profile install (npm install / link) before booting') + '\n')

  if (!dependencyChanged && !orderChanged) {
    process.stdout.write('nothing to do\n')
    return
  }
  if (!options.apply) {
    process.stdout.write('dry run; re-run with --apply to write\n')
    return
  }
  const stamp = new Date().toISOString().replaceAll(/[:.]/g, '-')
  await copyFile(file, file + '.bak-before-agent-team-tools-' + stamp)
  await writeFile(file, JSON.stringify(manifest, null, 2) + '\n')
  process.stdout.write('wrote ' + file + '\n')
  process.stdout.write('backup ' + file + '.bak-before-agent-team-tools-' + stamp + '\n')
  process.stdout.write('verify: dsh --profile ' + options.profile + ' --dump-config | grep -A3 \'id: tool-agent-team\'\n')
  if (options.profile === 'desktop') {
    process.stdout.write('note: the CLI refuses --profile desktop ("managed exclusively by the Electron application"); dump a scratch copy instead — INSTALL.md\n')
  }
  if (!resolved) {
    process.stdout.write('WARNING: ' + PACKAGE + ' is not resolvable from that profile yet; booting now would fail on the missing bundle.\n')
  }
}

try {
  await wire(parse(process.argv.slice(2)))
} catch (error) {
  process.stderr.write(error.message + '\n')
  process.exitCode = 1
}
