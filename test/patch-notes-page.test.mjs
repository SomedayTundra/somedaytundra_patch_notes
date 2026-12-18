import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {PatchNotes} from '../dist/index.js'

// Renders the page (from dist/, which `npm test` builds first) for one note with the given body.
const render = body => renderToStaticMarkup(createElement(PatchNotes, {
    notes: [{id: 'n', title: 'Note', body}],
    labels: ['CHART', 'QUIZ', 'SERVER'],
    ticketProjects: ['NHL'],
}))

// Each top-level list in the note body, in order: the heading it sits under and the category it's tagged with.
// Nested lists are skipped: they take their color from the list they sit in.
function topLevelLists(html) {
    const lists = []
    let heading, depth = 0
    for (const match of html.matchAll(/<(\/?)(h[1-6]|ul)\b([^>]*)>/g)) {
        const [whole, close, tag, attrs] = match
        if (tag !== 'ul') {
            if (!close) heading = html.slice(match.index + whole.length).match(/^[^<]*/)[0]
            continue
        }
        if (close) { depth--; continue }
        if (depth++ === 0) lists.push([heading, attrs.match(/data-category="([^"]*)"/)?.[1]])
    }
    return lists
}

// Regression: the bullet colors broke once a row of pills came between a category heading and its list, because
// the CSS only found a list sitting right after its heading. The page now tags every list with its category itself.
test('every list under a category heading is tagged with its category, pill rows or not', () => {
    const html = render([
        '## New', '', '`CHART`', '', '- added a thing', '  - nested detail', '',
        '`QUIZ` [NHL-5]', '', '- another thing', '',
        '## Improved', '', '`CHART`', '', '- a better thing', '',
        '## Fixed', '', '- a fixed thing', '',
        '### Aside', '', '- not under a category', '',
        '## Misc', '', '`SERVER`', '', '- a misc thing', '',
    ].join('\n'))

    assert.match(html, /<h2 data-category="new">New<\/h2>\s*<p class="patch-notes-pill-row">/,
        'the test note should put a pill row between the heading and its list')
    for (const category of ['new', 'improved', 'fixed', 'misc']) {
        assert.match(html, new RegExp(`<h2 data-category="${category}">`, 'i'), `the ${category} heading is tagged`)
    }
    assert.deepEqual(topLevelLists(html), [
        ['New', 'new'],
        ['New', 'new'],
        ['Improved', 'improved'],
        ['Fixed', 'fixed'],
        ['Aside', undefined],
        ['Misc', 'misc'],
    ])
})

// An app's ticket link, as NHL Stats' would be: NHL tickets link to its Jira page, any other project's stay plain.
function TicketLink({ticket, className, children}) {
    if (!ticket.startsWith('NHL-')) return createElement('span', {className}, children)
    return createElement('a', {href: `/jira?issue=${ticket}`, className}, children)
}

const renderLinked = body => renderToStaticMarkup(createElement(PatchNotes, {
    notes: [{id: 'n', title: 'Note', body}],
    labels: ['CHART', 'QUIZ', 'SERVER'],
    ticketProjects: ['NHL', 'DSH'],
    ticketLink: TicketLink,
}))

test('without a ticket link, ticket pills are plain spans', () => {
    const html = render('[NHL-5] `NHL-6` NHL-7\n\n- a thing')
    assert.doesNotMatch(html, /<a\b/)
    assert.equal(html.match(/<span class="patch-notes-ticket[^"]*">NHL-\d+<\/span>/g).length, 3)
})

test('every kind of ticket pill renders through the app\'s ticket link, with the bare id and the pill classes', () => {
    const html = renderLinked([
        '[NHL-5] `NHL-6` `[NHL-7]` `CHART`', '',
        '- fixed NHL-8, and **[NHL-9]** too', '',
        '[DSH-3]', '',
        '- shared with the dashboard', '',
    ].join('\n'))

    // the bracketed, code and bare forms all link, to the bare id; a pill followed by another keeps its gap class
    assert.match(html, /<p class="patch-notes-pill-row"><a href="\/jira\?issue=NHL-5" class="patch-notes-ticket patch-notes-pill-gap">NHL-5<\/a>/)
    assert.match(html, /<a href="\/jira\?issue=NHL-6" class="patch-notes-ticket patch-notes-pill-gap">NHL-6<\/a>/)
    assert.match(html, /<a href="\/jira\?issue=NHL-7" class="patch-notes-ticket patch-notes-pill-gap">NHL-7<\/a>/)
    assert.match(html, /<span class="patch-notes-tag">CHART<\/span><\/p>/)
    assert.match(html, /fixed <a href="\/jira\?issue=NHL-8" class="patch-notes-ticket">NHL-8<\/a>, and <strong><a href="\/jira\?issue=NHL-9" class="patch-notes-ticket">NHL-9<\/a><\/strong>/)
    // the link chose not to link another project's ticket; it's still a pill, and its row still a pill row
    assert.match(html, /<p class="patch-notes-pill-row"><span class="patch-notes-ticket">DSH-3<\/span><\/p>/)
    // no data-ticket attribute leaks into the page
    assert.doesNotMatch(html, /data-ticket/)
})

test('a ticket id inside a Markdown link or a code block is left alone', () => {
    const html = renderLinked('- see [the fix for NHL-5](https://example.com)\n\n```\nNHL-6\n```')
    assert.match(html, /<a href="https:\/\/example.com">the fix for NHL-5<\/a>/)
    assert.match(html, /<code>NHL-6\n<\/code>/)
    assert.doesNotMatch(html, /patch-notes-ticket/)
})

// The other half: the CSS has to color bullets from the list's own tag, and give every category a color.
test('the stylesheet colors bullets from the tag on the list itself', () => {
    const css = readFileSync(new URL('../css/patch-notes.css', import.meta.url), 'utf8')
    assert.match(css, /ul\[data-category] li::marker\s*\{\s*color:\s*var\(--category-color\)/)
    for (const category of ['new', 'improved', 'fixed', 'misc']) {
        assert.match(css, new RegExp(`(^|\\s)\\[data-category='${category}']\\s*\\{\\s*--category-color:`, 'm'),
            `${category} sets --category-color on the heading and its lists alike`)
    }
})
