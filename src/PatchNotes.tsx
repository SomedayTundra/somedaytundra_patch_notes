import {type ComponentType, type ReactNode, useMemo} from 'react'
import type {Element, ElementContent, Root, RootContent} from 'hast'
import Markdown, {type Components} from 'react-markdown'
import type {PatchNote} from './notes.ts'

// Bullets are grouped under a row of pills: any ticket ids first, then inline-code labels naming the areas they
// touch, one name per code span: one of the app's labels (`CHART`), several written side by side (`CHART` `SERVER`).
// A code span holding exactly one label name renders as a grey pill, and one holding only a ticket id renders as a
// ticket pill; any other inline code is left as ordinary code. An app can pass a component that links ticket pills
// (to its Jira page, say); every ticket pill, wherever it came from, then renders through it.
const CATEGORIES = new Set(['new', 'improved', 'fixed', 'misc'])
const NO_TICKET_PILLS = new Set(['code', 'pre', 'a'])

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const isBlank = (node: RootContent) => node.type === 'text' && node.value.trim() === ''

/** What PatchNotes passes the app's `ticketLink` component for each ticket pill. */
export interface PatchNoteTicketLinkProps {
    /** The bare ticket id, such as NHL-86 (a bracketed [NHL-86] in the note comes through without its brackets). */
    ticket: string
    /** The pill's classes: put them on whatever the component renders, so the link still looks like a pill. */
    className: string
    /** The pill's text, the bare id. */
    children: ReactNode
}

/** Everything that depends on the app's labels, Jira projects and ticket link, built once per set. */
function pillRules(labels: ReadonlySet<string>, ticketProjects: readonly string[],
                   TicketLink: ComponentType<PatchNoteTicketLinkProps> | undefined) {
    const projects = ticketProjects.map(escape).join('|')
    // Jira ticket ids, bare (NHL-86) or bracketed ([NHL-86]), render as orange pills showing the bare id.
    const ticket = projects ? new RegExp(`\\[(?:${projects})-\\d+]|\\b(?:${projects})-\\d+\\b`, 'g') : null
    const codeTicket = projects ? new RegExp(`^\\[?(?:${projects})-\\d+]?$`) : null
    const isCodeTicket = (text: string) => codeTicket?.test(text) ?? false

    function ticketPills(text: string): ElementContent[] {
        if (!ticket) return [{type: 'text', value: text}]
        const out: ElementContent[] = []
        let last = 0
        for (const match of text.matchAll(ticket)) {
            if (match.index > last) out.push({type: 'text', value: text.slice(last, match.index)})
            out.push({
                type: 'element',
                tagName: 'span',
                // the bare id, so the span() renderer below can hand it to the app's ticket link
                properties: {className: ['patch-notes-ticket'], dataTicket: match[0].replace(/^\[|]$/g, '')},
                children: [{type: 'text', value: match[0].replace(/^\[|]$/g, '')}],
            })
            last = match.index + match[0].length
        }
        if (last < text.length) out.push({type: 'text', value: text.slice(last)})
        return out
    }

    // A node that renders as a pill: a ticket pill, a code span the code() renderer below turns into label or
    // ticket pills, or bold/italic wrapping a single pill (**[NHL-29]**).
    function isPill(node: RootContent): boolean {
        if (node.type !== 'element') return false
        const classes = node.properties.className
        if (node.tagName === 'span' && Array.isArray(classes) && classes.includes('patch-notes-ticket')) return true
        if (node.tagName === 'code') {
            const [text] = node.children
            return node.children.length === 1 && text.type === 'text' && (labels.has(text.value) || isCodeTicket(text.value))
        }
        if (node.tagName === 'strong' || node.tagName === 'em') {
            const content = node.children.filter(child => !isBlank(child))
            return content.length === 1 && isPill(content[0])
        }
        return false
    }

    // Pills that follow one another are spaced only by a gap of their own (the label pill's margin-right), so drop
    // the typed whitespace between them, and give a ticket pill followed by another pill the same gap.
    function tightenPills(children: RootContent[]): RootContent[] {
        const out = children.filter((child, i) =>
            !(isBlank(child) && i > 0 && i < children.length - 1 && isPill(children[i - 1]) && isPill(children[i + 1])))
        out.forEach((child, i) => {
            if (child.type !== 'element' || !isPill(child) || !out[i + 1] || !isPill(out[i + 1])) return
            const classes = child.properties.className
            child.properties.className = [...(Array.isArray(classes) ? classes : []), 'patch-notes-pill-gap']
        })
        return out
    }

    // Rehype plugin: splits ticket ids out of text nodes, leaving code and links alone, then evens out the spacing
    // between neighboring pills, and marks a paragraph holding nothing but pills as the pill row that heads a group
    // of bullets.
    function rehypeTicketPills() {
        const visit = (node: Root | Element) => {
            const children: RootContent[] = node.children
            node.children = tightenPills(children.flatMap((child): RootContent[] => {
                if (child.type === 'text') return ticketPills(child.value)
                if (child.type === 'element' && !NO_TICKET_PILLS.has(child.tagName)) visit(child)
                return [child]
            })) as Element['children']
            if (node.type === 'element' && node.tagName === 'p' && node.children.some(isPill)
                && node.children.every(child => isBlank(child) || isPill(child))) {
                const classes = node.properties.className
                node.properties.className = [...(Array.isArray(classes) ? classes : []), 'patch-notes-pill-row']
            }
        }
        return (tree: Root) => visit(tree)
    }

    // A ticket pill: the app's link when it gave one, else a plain span. `classes` includes patch-notes-ticket.
    const ticketPill = (ticket: string, classes: string) => TicketLink
        ? <TicketLink ticket={ticket} className={classes}>{ticket}</TicketLink>
        : <span className={classes}>{ticket}</span>

    const components: Components = {
        code({children, className}) {
            if (typeof children === 'string') {
                if (labels.has(children)) return <span className='patch-notes-tag'>{children}</span>
                if (isCodeTicket(children)) {
                    const classes = ['patch-notes-ticket', className].filter(Boolean).join(' ')
                    return ticketPill(children.replace(/^\[|]$/g, ''), classes)
                }
            }
            return <code className={className}>{children}</code>
        },
        // the ticket pills rehypeTicketPills() split out of the text carry their id in data-ticket
        span({node, children, ...props}) {
            const ticket = node?.properties.dataTicket
            if (typeof ticket === 'string') return ticketPill(ticket, props.className ?? 'patch-notes-ticket')
            return <span {...props}>{children}</span>
        },
    }

    return {rehypePlugins: [rehypeTicketPills, rehypeCategories], components}
}

const textOf = (node: ElementContent): string =>
    node.type === 'text' ? node.value : node.type === 'element' ? node.children.map(textOf).join('') : ''

// Rehype plugin: tags a category heading (## New, ## Improved, ...) and every list after it, up to the next heading,
// with data-category, so the CSS can color the heading and its bullets. The lists sit under rows of pills rather than
// right after the heading, so the CSS can't find them from the heading alone.
function rehypeCategories() {
    return (tree: Root) => {
        let category: string | undefined
        for (const node of tree.children) {
            if (node.type !== 'element') continue
            if (/^h[1-6]$/.test(node.tagName)) {
                const text = textOf(node).trim().toLocaleLowerCase()
                category = node.tagName === 'h2' && CATEGORIES.has(text) ? text : undefined
            }
            if (category && (node.tagName === 'h2' || node.tagName === 'ul')) node.properties.dataCategory = category
        }
    }
}

export interface PatchNotesProps {
    /** The published notes, newest first: loadPatchNotes()'s result. */
    notes: readonly PatchNote[]
    /**
     * The label names that render as grey pills (the names in the app's patchNoteLabels.json). Pass a value that
     * doesn't change between renders, such as a module-level constant: the Markdown rules are rebuilt when it does.
     */
    labels: readonly string[]
    /** Jira project keys whose ticket ids render as orange pills, such as ['NHL']. Same advice as `labels`. */
    ticketProjects: readonly string[]
    /**
     * Renders each ticket pill, to make it a link: say, the app's router link to its Jira page with that issue open.
     * It gets the bare id and the pill's classes, and can return a plain `<span className={className}>` for a ticket
     * it can't link (another app's project). Leave it out and ticket pills are plain spans. Same advice as `labels`:
     * a component defined at module level, not inside the page's render.
     */
    ticketLink?: ComponentType<PatchNoteTicketLinkProps>
    /** Added to the list's own `patch-notes` class. */
    className?: string
}

/**
 * One card per day of published notes, newest first; the title carries the date. The notes are bundled at build
 * time, so there's nothing to fetch and nothing that can fail to load. Needs @somedaytundra/patch-notes/patch-notes.css.
 */
export function PatchNotes({notes, labels, ticketProjects, ticketLink, className}: PatchNotesProps) {
    const {rehypePlugins, components} = useMemo(
        () => pillRules(new Set(labels), ticketProjects, ticketLink), [labels, ticketProjects, ticketLink])
    return (
        <div className={['patch-notes', className].filter(Boolean).join(' ')}>
            {notes.length === 0 && <p>No patch notes have been published yet.</p>}
            {notes.map(note => (
                <article key={note.id} className='patch-notes-release'>
                    <header className='patch-notes-release-header'>
                        <h2>{note.title}</h2>
                    </header>
                    <div className='patch-notes-body'>
                        <Markdown components={components} rehypePlugins={rehypePlugins}>{note.body}</Markdown>
                    </div>
                </article>
            ))}
        </div>
    )
}
