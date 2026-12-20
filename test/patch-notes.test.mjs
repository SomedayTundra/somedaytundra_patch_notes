import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {test} from 'node:test'
import {loadConfig} from '../lib/config.mjs'
import {draft, ownCommits, systemPrompt} from '../lib/draft.mjs'
import {labelTools} from '../lib/labels.mjs'

// A small app repo: two pages, an API file that imports a .ts file as './x.js', a workflow, and a config.
function makeRepo({repos, config} = {}) {
    const dir = mkdtempSync(path.join(tmpdir(), 'st-patch-notes-'))
    const write = (file, text) => {
        mkdirSync(path.dirname(path.join(dir, file)), {recursive: true})
        writeFileSync(path.join(dir, file), text)
    }
    write('src/pages/Blog.tsx', "import {shared} from '@/lib/shared.ts'\nexport default shared\n")
    write('src/pages/Top40.tsx', "import {shared} from '../lib/shared'\nimport csv from '@/data/top40.csv?raw'\nexport default [shared, csv]\n")
    write('src/lib/shared.ts', 'export const shared = 1\n')
    write('src/data/top40.csv', 'a,b\n')
    write('api/blog.ts', "import {db} from './_lib/db.js'\nexport default db\n")
    write('api/_lib/db.ts', 'export const db = 1\n')
    write('.github/workflows/ci.yml', 'on: push\n')
    write('src/lib/patchNoteLabels.json', JSON.stringify([
        {name: 'BLOG', roots: ['src/pages/Blog.tsx', 'api/blog.ts']},
        {name: 'DB TOP 40', roots: ['src/pages/Top40.tsx']},
        {name: 'THEME'},
        {name: 'CI/CD', paths: ['.github/**']},
        {name: 'MISC', paths: ['*']},
        {name: 'SERVER'},
    ]))
    const git = (...args) => execFileSync('git', args, {cwd: dir, encoding: 'utf8'}).trim()
    git('init', '-q', '-b', 'main')
    git('config', 'user.email', 'test@example.com')
    git('config', 'user.name', 'Test')
    git('config', 'core.autocrlf', 'false')
    git('add', '.')
    git('commit', '-qm', 'start')
    write('patch-notes.config.json', JSON.stringify({
        product: 'Test App, a test',
        ticketExample: 'DSH-12',
        repos: repos ?? [{name: 'Dashboard', idPrefix: 'D', cursor: 'toSha', start: git('rev-parse', 'HEAD')}],
        ...config,
    }))
    return {dir, git, write}
}

function inRepo(dir, fn) {
    const cwd = process.cwd()
    process.chdir(dir)
    try {
        return fn()
    } finally {
        process.chdir(cwd)
    }
}

test('files earn labels through imports, aliases, ?raw imports, .js specifiers and globs', () => {
    const {dir} = makeRepo()
    inRepo(dir, () => {
        const tools = labelTools(loadConfig())
        assert.deepEqual([...tools.labelsForFile('src/lib/shared.ts')].sort(), ['BLOG', 'DB TOP 40'])
        assert.deepEqual([...tools.labelsForFile('src/data/top40.csv')], ['DB TOP 40'])
        assert.deepEqual([...tools.labelsForFile('api/_lib/db.ts')], ['BLOG'])
        assert.deepEqual([...tools.labelsForFile('.github/workflows/ci.yml')], ['CI/CD'])
        // MISC is dropped next to another label of the app's own, kept alone, and an unclaimed file counts as MISC
        assert.deepEqual(tools.labelsForCommit(['package.json', 'src/pages/Blog.tsx']), ['BLOG'])
        assert.deepEqual(tools.labelsForCommit(['package.json']), ['MISC'])
        assert.deepEqual(tools.labelsForCommit(['gone/file.ts']), ['MISC'])
        assert.deepEqual(tools.labelsForCommit(['package.json'], {themeBump: true}), ['THEME'])
    })
})

test('tidyPills groups bullets under ordered pill rows, and running it twice changes nothing', () => {
    const {dir} = makeRepo()
    inRepo(dir, () => {
        const {tidyPills} = labelTools(loadConfig())
        const body = [
            '## New', '',
            '- `DB TOP 40` `BLOG` [DSH-9] one',
            '- [DSH-9] `BLOG` `DB TOP 40` two',
            '- `BLOG + MISC` three',
        ].join('\n')
        const tidy = tidyPills(body)
        assert.equal(tidy, [
            '## New', '',
            '[DSH-9] `BLOG` `DB TOP 40`', '',
            '- one',
            '- two', '',
            '`BLOG` `MISC`', '',
            '- three',
        ].join('\n'))
        assert.equal(tidyPills(tidy), tidy)
    })
})

test('the prompt for a one-repo app uses its own ids, labels and ticket example', () => {
    const {dir} = makeRepo()
    inRepo(dir, () => {
        const prompt = systemPrompt(loadConfig())
        assert.match(prompt, /^You write patch notes for Test App, a test\./)
        assert.match(prompt, /\{D1\}, \{D2\}, \.\.\./)
        assert.match(prompt, /"- \{D3 D4\} \.\.\."/)
        assert.match(prompt, /\[DSH-12\] `BLOG` `DB TOP 40`/)
        assert.doesNotMatch(prompt, /different repos/)
    })
})

test('the first draft starts from the config\'s start commit and labels bullets from their commits', () => {
    const {dir, git, write} = makeRepo()
    write('src/pages/Top40.tsx', 'export default 2\n')
    git('commit', '-qam', '[DSH-3] * new albums')
    write('README.md', 'hi\n')
    git('add', '.')
    git('commit', '-qm', '[no Jira] * readme')
    let seen
    inRepo(dir, () => draft(loadConfig(), {
        now: new Date('2026-12-14T18:00:00Z'),
        complete({system, input}) {
            seen = {system, input}
            return '## New\n\n- {D1} [DSH-3] new albums\n\n## Misc\n\n- {D2} readme'
        },
    }))
    assert.match(seen.input, /^Dashboard commits \(id, date, then message\):\n- \{D1\} \d{4}-\d{2}-\d{2} \[DSH-3] \* new albums\n- \{D2\} /)
    const note = readFileSync(path.join(dir, 'patch-notes/2026-12-14.md'), 'utf8')
    assert.equal(note, [
        '---',
        'date: 2026-12-14',
        `toSha: ${git('rev-parse', 'HEAD')}`,
        '---', '',
        '## New', '',
        '[DSH-3] `DB TOP 40`', '',
        '- new albums', '',
        '## Misc', '',
        '`MISC`', '',
        '- readme', '',
    ].join('\n'))
})

test('only commits ticketed to the app\'s own Jira projects, or to none, are covered', () => {
    const commit = (message) => ({sha: message, text: `2026-12-20 ${message}`, files: []})
    const texts = (commits) => commits.map(c => c.text.slice(11))
    const commits = [
        commit('[NHL-5] * standings fix'),
        commit('[DSH-41] * shared package bump'),
        commit('[no Jira] * readme'),
        commit('plain message'),
        commit('[NHL-6] [DSH-7] * shared and ours'),
        commit('[DSH-8][NHL-9] * ours too'),
        commit('[DSH-10] * mentions [NHL-11] later, still not ours'),
        commit('[NHL-12] * like [DSH-13] did'),
    ]
    assert.deepEqual(texts(ownCommits(commits, ['NHL'])), [
        '[NHL-5] * standings fix',
        '[no Jira] * readme',
        'plain message',
        '[NHL-6] * shared and ours',
        '[NHL-9] * ours too',
        '[NHL-12] * like did',
    ])
    // unset keeps everything as it was
    assert.equal(ownCommits(commits, null), commits)
})

test('a draft with ticketProjects leaves out other projects\' commits, and drafts nothing when they\'re all there is', () => {
    const {dir, git, write} = makeRepo({config: {ticketProjects: ['DSH']}})
    write('src/pages/Top40.tsx', 'export default 2\n')
    git('commit', '-qam', '[NHL-3] * shared theme bump')
    let calls = 0
    const complete = ({input}) => {
        calls++
        assert.doesNotMatch(input, /NHL-3/)
        return '## New\n\n- {D1} [DSH-4] new albums'
    }
    inRepo(dir, () => draft(loadConfig(), {now: new Date('2026-12-14T18:00:00Z'), complete}))
    assert.equal(calls, 0)

    write('src/pages/Top40.tsx', 'export default 3\n')
    git('commit', '-qam', '[DSH-4] * new albums')
    inRepo(dir, () => draft(loadConfig(), {now: new Date('2026-12-14T18:00:00Z'), complete}))
    assert.equal(calls, 1)
    assert.match(readFileSync(path.join(dir, 'patch-notes/2026-12-14.md'), 'utf8'), /\[DSH-4] `DB TOP 40`\n\n- new albums/)
})

test('the config refuses ticketProjects that aren\'t Jira project keys', () => {
    const {dir} = makeRepo({config: {ticketProjects: ['nhl']}})
    inRepo(dir, () => assert.throws(() => loadConfig(), /ticketProjects/))
})

test('the config refuses a second repo whose label isn\'t a known label', () => {
    const {dir} = makeRepo({repos: [
        {name: 'Client', idPrefix: 'C', cursor: 'clientToSha', start: 'x'},
        {name: 'Server', idPrefix: 'S', cursor: 'serverToSha', path: '../server', label: 'NOPE'},
    ]})
    inRepo(dir, () => assert.throws(() => loadConfig(), /repos\[1\]\.label/))
})
