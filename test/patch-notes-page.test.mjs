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

// The other half: the CSS has to color bullets from the list's own tag, and give every category a color.
test('the stylesheet colors bullets from the tag on the list itself', () => {
    const css = readFileSync(new URL('../css/patch-notes.css', import.meta.url), 'utf8')
    assert.match(css, /ul\[data-category] li::marker\s*\{\s*color:\s*var\(--category-color\)/)
    for (const category of ['new', 'improved', 'fixed', 'misc']) {
        assert.match(css, new RegExp(`(^|\\s)\\[data-category='${category}']\\s*\\{\\s*--category-color:`, 'm'),
            `${category} sets --category-color on the heading and its lists alike`)
    }
})
