// Reads an app's patch-notes.config.json, from the app repo's root (the directory the tools run in). See the
// README's "Config" section for every setting.

import {readFileSync} from 'node:fs'
import path from 'node:path'

export const CONFIG_FILE = 'patch-notes.config.json'

function fail(message) {
    throw new Error(`${CONFIG_FILE}: ${message}`)
}

/**
 * The app's config with defaults filled in, plus `labels` (the parsed label file). `repos[0]` is the app's own repo
 * (path '.'), whose commits are labeled from the files they touch; every other repo's commits all get its `label`.
 */
export function loadConfig(cwd = process.cwd()) {
    const raw = JSON.parse(readFileSync(path.join(cwd, CONFIG_FILE), 'utf8'))
    if (!raw.product) fail('`product` (what the app is, for the drafting prompt) is required')
    if (!Array.isArray(raw.repos) || raw.repos.length === 0) fail('`repos` needs at least the app\'s own repo')

    const labelsFile = raw.labels ?? 'src/lib/patchNoteLabels.json'
    const labels = JSON.parse(readFileSync(path.join(cwd, labelsFile), 'utf8'))
    const labelNames = new Set(labels.map(label => label.name))

    const repos = raw.repos.map((repo, i) => {
        const home = i === 0
        if (!repo.name) fail(`repos[${i}] needs a \`name\``)
        if (!/^[A-Z]$/.test(repo.idPrefix ?? '')) fail(`repos[${i}].idPrefix must be one capital letter`)
        if (!repo.cursor) fail(`repos[${i}] needs a \`cursor\` (the frontmatter key holding its last covered commit)`)
        if (home && (repo.path ?? '.') !== '.') fail('repos[0] is the app\'s own repo, so its path must be "."')
        if (home && repo.label) fail('repos[0] is labeled from its files, so it takes no `label`')
        if (!home && !repo.path) fail(`repos[${i}] needs a \`path\` to its checkout`)
        if (!home && !labelNames.has(repo.label)) fail(`repos[${i}].label must be one of the names in ${labelsFile}`)
        return {
            ...repo,
            home,
            // an env var (set by the workflow to where it checked the repo out) wins over the local path
            path: home ? '.' : (repo.pathEnv && process.env[repo.pathEnv]) || repo.path,
        }
    })
    if (new Set(repos.map(repo => repo.idPrefix)).size !== repos.length) fail('each repo needs its own idPrefix')
    if (new Set(repos.map(repo => repo.cursor)).size !== repos.length) fail('each repo needs its own cursor')

    const catchAllLabel = raw.catchAllLabel ?? 'MISC'
    if (!labelNames.has(catchAllLabel)) fail(`catchAllLabel "${catchAllLabel}" isn't in ${labelsFile}`)
    const themeLabel = raw.themeLabel === undefined ? 'THEME' : raw.themeLabel
    if (themeLabel !== null && !labelNames.has(themeLabel)) fail(`themeLabel "${themeLabel}" isn't in ${labelsFile} (null turns it off)`)

    // the app's own Jira projects; unset, commits aren't filtered by ticket at all
    const ticketProjects = raw.ticketProjects ?? null
    if (ticketProjects !== null && (!Array.isArray(ticketProjects) || ticketProjects.length === 0
        || !ticketProjects.every(key => typeof key === 'string' && /^[A-Z][A-Z0-9]*$/.test(key)))) {
        fail('`ticketProjects` must be a list of Jira project keys, such as ["NHL"]')
    }

    return {
        product: raw.product,
        notesDir: raw.notesDir ?? 'patch-notes',
        labelsFile,
        labels,
        catchAllLabel,
        themeLabel,
        themePackage: raw.themePackage ?? 'somedaytundra_theme',
        aliases: raw.aliases ?? {'@/': 'src/'},
        ticketExample: raw.ticketExample ?? 'ABC-12',
        ticketProjects,
        timeZone: process.env.PATCH_NOTES_TZ ?? raw.timeZone ?? 'America/Chicago',
        model: process.env.PATCH_NOTES_MODEL ?? raw.model ?? 'sonnet',
        draftRemote: process.env.DRAFT_REMOTE ?? 'origin',
        repos,
    }
}
