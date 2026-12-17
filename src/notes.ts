// Published patch notes are patch-notes/YYYY-MM-DD.md files in the app's repo, bundled at build time by the app
// (Vite's import.meta.glob has to run in the app, not here) and handed to loadPatchNotes(). Only files named
// YYYY-MM-DD.md count as published, which keeps helpers like STYLE.md off the page. There is one file per day: later
// changes that day are added to it, not given a second file. Drafts never reach this list: they live on
// patch-notes/draft-* branches until their PR merges (see lib/draft.mjs).

export interface PatchNote {
    /** Filename without .md, unique, e.g. '2026-10-01'. */
    id: string
    title: string
    /** yyyy-mm-dd */
    date: string
    /** Markdown, frontmatter stripped. */
    body: string
}

const NOTE_FILE = /\/(\d{4}-\d{2}-\d{2})\.md$/

/** 'yyyy-mm-dd' as 'mm-dd-yyyy'. */
function displayDate(date: string): string {
    const [year, month, day] = date.split('-')
    return `${month}-${day}-${year}`
}

/** One note file's text: `key: value` frontmatter between leading `---` fences, then Markdown. */
export function parsePatchNote(id: string, text: string): PatchNote {
    const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
    const meta: Record<string, string> = {}
    for (const line of match?.[1].split(/\r?\n/) ?? []) {
        const pair = line.match(/^(\w+):\s*(.*)$/)
        if (pair) meta[pair[1]] = pair[2].replace(/^["']|["']$/g, '')
    }
    const date = meta.date ?? id
    // built from the date (shown MM-dd-yyyy) unless the file sets a hand-written title
    return {id, title: meta.title ?? `Patch notes for ${displayDate(date)}`, date, body: match ? match[2] : text}
}

/**
 * The published notes, newest first, from the app's bundled note files (path -> text), for example:
 *
 *     import.meta.glob<string>('/patch-notes/*.md', {query: '?raw', import: 'default', eager: true})
 */
export function loadPatchNotes(files: Record<string, string>): PatchNote[] {
    return Object.entries(files)
        .flatMap(([file, text]) => {
            const id = file.match(NOTE_FILE)?.[1]
            return id ? [parsePatchNote(id, text)] : []
        })
        .sort((a, b) => b.id.localeCompare(a.id))
}
