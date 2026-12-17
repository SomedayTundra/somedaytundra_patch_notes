#!/usr/bin/env node
// st-patch-notes draft         drafts today's note from new commits (the app's patch-notes-draft workflow runs it)
// st-patch-notes check [--list] fails if any tracked file earns no label, or a note joins labels in one pill
//
// Run from the app repo's root, which holds patch-notes.config.json. See the package README.

import {loadConfig} from '../lib/config.mjs'
import {check} from '../lib/check.mjs'
import {draft} from '../lib/draft.mjs'

const [command, ...args] = process.argv.slice(2)

try {
    if (command === 'draft') {
        draft(loadConfig())
    } else if (command === 'check') {
        if (!check(loadConfig(), {list: args.includes('--list')})) process.exitCode = 1
    } else {
        console.error('usage: st-patch-notes draft | st-patch-notes check [--list]')
        process.exitCode = 2
    }
} catch (error) {
    console.error(error)
    process.exitCode = 1
}
