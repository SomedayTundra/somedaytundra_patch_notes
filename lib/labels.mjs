// Works out which patch-note labels (the app's Jira components) a commit to the app's own repo gets from the files it
// touched, and puts the pills in a note body in order. Used by draft.mjs and check.mjs. Run from the app repo's root.
//
// Each label in the app's label file (patchNoteLabels.json) can have:
//   roots: a page's top-level component(s). Every file a root imports, directly or not, gets the label, so a file
//          shared by several pages (a select, a logo) gets every one of those pages' labels.
//   paths: glob patterns (repo-relative; * stays within a folder, ** crosses folders) for files the import graph
//          doesn't reach, such as workflows and config.
// The catch-all label (MISC) is dropped whenever a file set also earned some other label of the app's own.
// Other repos' commits aren't classified here: each of those repos has one label for everything (SERVER).

import {existsSync, readFileSync, statSync} from 'node:fs'
import path from 'node:path'

function globToRegExp(glob) {
    let source = ''
    for (let i = 0; i < glob.length; i++) {
        const char = glob[i]
        if (char === '*' && glob[i + 1] === '*') {
            const slash = glob[i + 2] === '/'
            source += slash ? '(?:.*/)?' : '.*'
            i += slash ? 2 : 1
        } else if (char === '*') {
            source += '[^/]*'
        } else {
            source += char.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
        }
    }
    return new RegExp(`^${source}$`)
}

// Local imports only: aliased paths ('@/x' is src/x) and relative ones, with or without an extension.
const IMPORT = /(?:\bfrom|\bimport)\s*\(?\s*['"]([^'"]+)['"]/g
const EXTENSIONS = ['', '.ts', '.tsx', '.js', '.mjs', '.json', '/index.ts', '/index.tsx']

// Alphabetical, but numbers within a name compare as numbers, so NHL-9 sorts before NHL-55.
const byName = (a, b) => a.localeCompare(b, 'en', {numeric: true})

const LEADING_LABEL = /^`([^`]+)`(\s*)/
const LEADING_TICKET = /^(\*\*|\*|)\[([A-Z]+-\d+)]\1(\s*)/

/** Every name in its own backticks, so each renders as its own pill: `CHART` `SERVER`, never `CHART + SERVER`. */
export const pillsFor = names => names.map(name => `\`${name}\``).join(' ')

/** The label tools for one app, from its config (see config.mjs). */
export function labelTools(config) {
    const {labels: LABELS, catchAllLabel: CATCH_ALL, themeLabel, aliases} = config
    const LABEL_NAMES = new Set(LABELS.map(label => label.name))
    // labels that other repos' commits get; like the catch-all, they don't count as one of the app's own
    const REPO_LABELS = new Set(config.repos.filter(repo => !repo.home).map(repo => repo.label))
    const PATH_RULES = LABELS.flatMap(label => (label.paths ?? []).map(glob => ({label: label.name, pattern: globToRegExp(glob)})))

    function resolveImport(fromFile, spec) {
        // a ?raw or ?url import names the file before the query
        spec = spec.replace(/\?.*$/, '')
        let base = null
        for (const [alias, target] of Object.entries(aliases)) {
            if (spec.startsWith(alias)) base = target + spec.slice(alias.length)
        }
        if (base === null && (spec.startsWith('./') || spec.startsWith('../'))) base = path.posix.join(path.posix.dirname(fromFile), spec)
        if (base === null) return null
        // TypeScript run as Node ESM imports ./x.ts as './x.js'
        const candidates = [...EXTENSIONS.map(ext => base + ext), ...(/\.js$/.test(base) ? [base.replace(/\.js$/, '.ts'), base.replace(/\.js$/, '.tsx')] : [])]
        return candidates.find(candidate => existsSync(candidate) && statSync(candidate).isFile()) ?? null
    }

    function importsOf(file) {
        if (!/\.(?:ts|tsx|js|mjs)$/.test(file) || !existsSync(file)) return []
        return [...readFileSync(file, 'utf8').matchAll(IMPORT)]
            .map(match => resolveImport(file, match[1]))
            .filter(Boolean)
    }

    // file -> labels it earns through the import graph, built once from the working tree.
    let rootLabels = null
    function labelsFromRoots() {
        if (rootLabels) return rootLabels
        rootLabels = new Map()
        for (const label of LABELS) {
            for (const root of label.roots ?? []) {
                const seen = new Set()
                const stack = [root]
                while (stack.length) {
                    const file = stack.pop()
                    if (seen.has(file) || !existsSync(file)) continue
                    seen.add(file)
                    stack.push(...importsOf(file))
                }
                for (const file of seen) {
                    if (!rootLabels.has(file)) rootLabels.set(file, new Set())
                    rootLabels.get(file).add(label.name)
                }
            }
        }
        return rootLabels
    }

    /** The labels one file of the app's repo earns, before the catch-all is dropped; empty if nothing claims it. */
    function labelsForFile(file) {
        const labels = new Set(labelsFromRoots().get(file) ?? [])
        for (const rule of PATH_RULES) if (rule.pattern.test(file)) labels.add(rule.label)
        return labels
    }

    /** Sorts label names alphabetically and drops the catch-all when any other label of the app's own is present. */
    function orderLabels(labels) {
        const set = new Set(labels)
        if ([...set].some(name => name !== CATCH_ALL && !REPO_LABELS.has(name))) set.delete(CATCH_ALL)
        return [...set].sort(byName)
    }

    /**
     * Labels for a commit to the app's repo, from the files it touched. A file nothing claims (for instance one
     * deleted since) counts as the catch-all. `themeBump` is true when the commit changed which version of the theme
     * package is used: that's a THEME change, though it only shows up as package.json and package-lock.json.
     */
    function labelsForCommit(files, {themeBump = false} = {}) {
        const labels = new Set()
        for (const file of files) {
            const own = labelsForFile(file)
            if (own.size === 0) labels.add(CATCH_ALL)
            for (const label of own) labels.add(label)
        }
        if (themeBump && themeLabel) labels.add(themeLabel)
        return orderLabels(labels.size ? labels : [CATCH_ALL])
    }

    const formatLabel = labels => pillsFor(orderLabels(labels))

    /**
     * The label names in the backticked spans at the start of a bullet's text, and the text after them. A span may
     * hold one name or (the old, combined form) several joined by "+"; both count. `combined` is true when any span
     * held more than one name. Names are matched as written unless `anyCase`, which uppercases them first.
     */
    function leadingLabels(bullet, {anyCase = false} = {}) {
        const names = []
        let combined = false
        let rest = bullet
        for (let m; (m = rest.match(LEADING_LABEL));) {
            const parts = m[1].split('+').map(name => anyCase ? name.trim().toUpperCase() : name.trim())
            if (!parts.every(name => LABEL_NAMES.has(name))) break
            names.push(...parts)
            combined ||= parts.length > 1
            rest = rest.slice(m[0].length)
        }
        return {names, combined, rest}
    }

    /**
     * The pills at the start of a bullet's text (without its "- "), labels and tickets in any order: its label names
     * as written, its tickets ({id, text}, where text keeps any bold or italic), whether tickets written next to each
     * other were all written with no space between them (`tight`), and the text after them all.
     */
    function splitPills(bullet) {
        const names = [], tickets = [], ticketGaps = []
        let rest = bullet
        let gapAfterTicket = null // the whitespace after the last pill, when that pill was a ticket
        for (;;) {
            const labels = leadingLabels(rest)
            names.push(...labels.names)
            if (labels.names.length > 0) gapAfterTicket = null
            rest = labels.rest
            const m = rest.match(LEADING_TICKET)
            if (!m) break
            if (gapAfterTicket !== null) ticketGaps.push(gapAfterTicket)
            tickets.push({id: m[2], text: m[0].trimEnd()})
            gapAfterTicket = m[3]
            rest = rest.slice(m[0].length)
        }
        const tight = ticketGaps.length > 0 && ticketGaps.every(gap => gap === '')
        return {names, tickets, tight, rest}
    }

    /**
     * Puts the pills at the start of a bullet's text (without its "- ") in order: the ticket ids ([NHL-55],
     * **[NHL-29]**) alphabetically, then one pill per label name, alphabetically. A combined `A + B` label is split
     * into `A` `B`. Names are sorted as written: the catch-all is not dropped, since a label written by hand says what
     * its author meant. Text after the pills is left alone.
     */
    function orderPills(bullet) {
        const {names, tickets, tight, rest} = splitPills(bullet)
        if (names.length === 0 && tickets.length === 0) return bullet
        // Tickets written with no space between them ([NHL-1][NHL-2]) stay that way; every other gap is one space.
        const ticketPills = [...tickets].sort((a, b) => byName(a.id, b.id)).map(ticket => ticket.text).join(tight ? '' : ' ')
        const labelPills = [...new Set(names)].sort(byName).map(name => `\`${name}\``).join(' ')
        return [ticketPills, labelPills, rest].filter(Boolean).join(' ')
    }

    /** True for a line that holds nothing but pills: the row a group of bullets sits under. */
    function isPillRow(line) {
        const {names, tickets, rest} = splitPills(line.trim())
        return (names.length > 0 || tickets.length > 0) && rest === ''
    }

    /**
     * Groups a note body's bullets under rows of pills. Bullets that start with pills (as the draft writes them) lose
     * them, and each run of bullets with the same pills (label names and ticket ids together, in any order) gets one
     * row of those pills, on a line of its own, above it:
     *
     *     [NHL-113] `CHART` `STANDINGS`
     *
     *     - As we run out of room, ...
     *     - As date pickers run out of room, ...
     *
     * A row already in the body (an earlier run's output, or a hand edit) starts a group too, and a bullet with no
     * pills belongs to the group above it, so grouping a body twice changes nothing, and new bullets merged in after a
     * group with the same pills join it. Each `## ` heading starts over. Pills are put in order (orderPills), rows
     * included. Other lines are left alone, apart from blank lines around rows being evened out.
     */
    function tidyPills(body) {
        const eol = body.includes('\r\n') ? '\r\n' : '\n'
        const out = []
        // one blank line between blocks, none at the start
        const push = line => {
            if (line === '' && (out.length === 0 || out.at(-1) === '')) return
            out.push(line)
        }
        const keyOf = ({names, tickets}) =>
            JSON.stringify([[...new Set(names)].sort(byName), [...new Set(tickets.map(t => t.id))].sort(byName)])
        let current = null
        let afterRow = false
        for (const line of body.split(/\r?\n/)) {
            if (afterRow && line.trim() !== '') push('')
            afterRow = false
            if (/^##\s/.test(line)) current = null
            if (isPillRow(line)) {
                current = keyOf(splitPills(line.trim()))
                push('')
                push(orderPills(line.trim()))
                afterRow = true
                continue
            }
            if (!line.startsWith('- ')) {
                push(line.trim() === '' ? '' : line)
                continue
            }
            const pills = splitPills(line.slice(2))
            if (pills.names.length === 0 && pills.tickets.length === 0) {
                push(line)
                continue
            }
            const key = keyOf(pills)
            if (key !== current) {
                current = key
                const ordered = orderPills(line.slice(2))
                const row = ordered.slice(0, ordered.length - pills.rest.length).trimEnd()
                push('')
                push(row)
                push('')
            }
            push(`- ${pills.rest}`)
        }
        while (out.at(-1) === '') out.pop()
        return out.join(eol)
    }

    return {
        LABELS, LABEL_NAMES, CATCH_ALL,
        labelsForFile, orderLabels, labelsForCommit, formatLabel,
        leadingLabels, orderPills, isPillRow, tidyPills,
    }
}
