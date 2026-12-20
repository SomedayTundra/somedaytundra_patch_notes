# @somedaytundra/patch-notes

The SomedayTundra patch notes, shared by NHL Stats and the SomedayTundra dashboard: the page that shows them, and
the tools that draft them from commits and label them.

| Import | What it gives you |
|---|---|
| `@somedaytundra/patch-notes` | `PatchNotes` (the list of cards, one per day, newest first), `loadPatchNotes()` (the app's bundled note files to `PatchNote`s) and `parsePatchNote()`. |
| `@somedaytundra/patch-notes/patch-notes.css` | The cards and pills, in the theme's `--st-*` colors, so they follow Glacier Forest and Aurora. |
| `st-patch-notes` (bin) | `st-patch-notes draft` drafts today's note from new commits; `st-patch-notes check [--list]` checks every file earns a label. |

Each app keeps its own notes (`patch-notes/YYYY-MM-DD.md`), its labels (`src/lib/patchNoteLabels.json`), its config
(`patch-notes.config.json`) and its drafting workflow. Everything that works on them lives here, so a fix lands in both
apps with one release.

## How it works

- **Notes.** Published notes are `patch-notes/YYYY-MM-DD.md` at the app repo's root, one file per day. Each file's
  frontmatter has `date` and one cursor per repo in the config (`clientToSha`, `serverToSha`, ...): the last commit of
  that repo it covers. `title` is optional; the page builds one from the date.
- **Drafting.** The app's `patch-notes-draft` workflow runs `st-patch-notes draft` on each push to main. It has Claude
  sort the commit messages since the newest note's cursors (an open draft's or a published file's, whichever is newer)
  into New / Improved / Fixed / Misc, keeping the author's words, and opens a PR from that day's
  `patch-notes/draft-YYYY-MM-DD` branch. That PR is the draft; merging it publishes. Later pushes the same day merge new
  bullets into the open draft without touching hand edits. Before the first note exists, each repo's `start` commit in
  the config is where drafting begins. With `ticketProjects` set, commits ticketed only to another app's Jira space
  aren't drafted (see **Config**).
- **Labels** come from the files a commit touched, not from the model. In the label file, each label's `roots` are a
  page's top-level components, and every file they import (directly or not; `@/` and relative imports, `?raw` imports,
  and `./x.js` meaning `./x.ts`) earns the label; its `paths` are globs for files no page imports. A commit's labels are
  the union over its files, with the catch-all (`MISC`) dropped when it earned another, plus `THEME` when it changed the
  theme version in `package.json`. Every commit to another repo in the config (NHL Stats' server) gets that repo's
  `label`. A change in a commit message that starts with its own backticked label names, in any case (`` `quiz` ``,
  `` `server` `jira` ``), gets exactly those.
- **Pills.** Bullets are grouped under a row of pills (ticket ids first, then labels, each alphabetically), one name per
  backticked span: `` `CHART` `SERVER` ``, never `` `CHART + SERVER` ``. `check` fails on a combined one.
- **The page** renders a code span holding one label name as a grey pill and a ticket id (`[NHL-5]`, `DSH-12`) of the
  app's Jira projects as an orange pill. Given a `ticketLink` component, it renders every ticket pill through it, so
  the app can link a pill to its Jira page with that issue open.

## Using it in an app

1. **Install** a tagged release: `npm install "github:SomedayTundra/somedaytundra_patch_notes#v0.1.0"`. Its `prepare`
   builds `dist/`, so an app with `strict-allow-scripts` approves it by repo in `allowScripts`:
   `"github:SomedayTundra/somedaytundra_patch_notes": true`.
2. **CSS**, after Tailwind and the theme:

   ```css
   @import "tailwindcss";
   @import "@somedaytundra/theme/theme.css";
   @import "@somedaytundra/patch-notes/patch-notes.css";
   ```

   To place the list in a frame of your own, set `--patch-notes-max-width` (48rem), `--patch-notes-margin-inline`
   (auto) or `--patch-notes-padding` (1.5rem 1rem) on an ancestor. These rules sit outside Tailwind's layers, so utility
   classes on the list itself won't override them.
3. **The page:**

   ```tsx
   import { loadPatchNotes, PatchNotes, type PatchNoteTicketLinkProps } from '@somedaytundra/patch-notes'
   import { Link } from '@tanstack/react-router'
   import patchNoteLabels from '@/lib/patchNoteLabels.json'

   const notes = loadPatchNotes(import.meta.glob<string>('/patch-notes/*.md', { query: '?raw', import: 'default', eager: true }))
   const labels = patchNoteLabels.map((label) => label.name)
   const ticketProjects = ['NHL']

   // optional: each ticket pill links to the app's Jira page with that issue open
   function TicketLink({ ticket, className, children }: PatchNoteTicketLinkProps) {
       return <Link to="/jira" search={{ issue: ticket }} className={className}>{children}</Link>
   }

   export default function PatchNotesPage() {
       return <PatchNotes notes={notes} labels={labels} ticketProjects={ticketProjects} ticketLink={TicketLink} />
   }
   ```

   Keep `labels`, `ticketProjects` and `ticketLink` module-level constants: the Markdown rules are rebuilt when they
   change. `ticketLink` gets each pill's bare id (`NHL-5`, brackets dropped) and its classes, which it should keep so
   the link still looks like a pill (the stylesheet darkens an `a.patch-notes-ticket` on hover). For a ticket the app
   can't link, such as another app's project, it can return a plain `<span className={className}>{children}</span>`.
4. **Config and labels**, at the repo root: `patch-notes.config.json` (below) and the label file it names.
5. **Scripts and CI:** `"check:patch-note-labels": "st-patch-notes check"` in `package.json`, run in CI; and a
   `.github/workflows/patch-notes-draft.yml` that runs `npx st-patch-notes draft` (copy NHL Stats' or the dashboard's).
   It needs the repo secret `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`) and Settings > Actions > General >
   "Allow GitHub Actions to create and approve pull requests".
6. **Local development**, as with the theme: the apps' `vite.config.ts` alias `@somedaytundra/patch-notes` and its CSS
   to `../somedaytundra_patch_notes` when its `dist/` is built (`ST_PATCH_NOTES_SOURCE=github` uses the release), and
   `tsconfig.app.json` lists the checkout's types first. Run `npm run dev` here to rebuild on save.

## Config

`patch-notes.config.json`, at the app repo's root:

| Key | |
|---|---|
| `product` | Required. What the app is, for the drafting prompt: "NHL Stats, a web app for browsing ...". |
| `repos` | Required. The repos whose commits the notes cover. The first is the app's own (path `.`), labeled from its files. Each has `name` (shown to the model), `idPrefix` (one capital letter: commits are `{C1}`, `{C2}`, ...), `cursor` (its frontmatter key) and optionally `start` (the commit drafting starts after, before any note exists). Every other repo also has `path` (its local checkout), `label` (what all its commits get) and optionally `pathEnv` (an env var the workflow sets to where it checked the repo out). |
| `labels` | The label file. Default `src/lib/patchNoteLabels.json`. |
| `ticketExample` | A ticket id for the prompt's examples, such as `NHL-55`. |
| `ticketProjects` | The app's own Jira project keys, such as `["NHL"]`. Set, a commit whose subject starts only with other projects' tickets (`[DSH-41] ...`, shared work tracked in the other app's space) is left out of the drafts, and other projects' ticket ids are taken out of the commits that stay, so they never become pills. Commits with no ticket are kept. Unset, every commit is drafted as written. |
| `catchAllLabel` | Default `MISC`. |
| `themeLabel`, `themePackage` | The label a theme version change earns (default `THEME`; `null` turns it off), and the package name that marks one (default `somedaytundra_theme`). |
| `aliases` | Import aliases to follow. Default `{"@/": "src/"}`. |
| `notesDir`, `timeZone`, `model` | Default `patch-notes`, `America/Chicago` (where "today" is taken), `sonnet`. The env vars `PATCH_NOTES_TZ` and `PATCH_NOTES_MODEL` override the last two; `DRAFT_REMOTE` (default `origin`) is where the draft branches are. |

A `patch-notes/STYLE.md` in the app, if there is one, is added to the prompt as house style.

## Working on it

- `npm run build` (or `npm run dev` to watch) builds `dist/`. `npm test` runs the tools' tests (`node --test`).
- **Releasing:** bump `version` in `package.json`, tag `vX.Y.Z` and push the tag, then bump the `#vX.Y.Z` in both apps'
  `package.json` and run `npm install` in each. Keep NHL Stats and the dashboard on the same version.
