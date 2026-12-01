# Repository Guidelines

## Project Structure

Agenda Virtual is an offline-capable agenda with a Brazilian Portuguese interface. Browser code and assets live in `public/`. Start with `app.js` for UI behavior, `store.js` for IndexedDB persistence, and `csv.js` for backup and restore. The CSV importer and sync API share version validation in `public/records.js`.

The Worker entry point in `worker/index.js` serves assets and routes `/api/sync` to `worker/api.js`. For schema changes, add a SQL migration under `drizzle/` and append its entry to `drizzle/meta/_journal.json`. Keep applied migrations intact.

## Build, Test, and Develop

Use Node.js 24 or later. Run these commands from the repository root.

- `npm run dev` builds and serves the app at `http://localhost:4173` with a simulated account and in-memory SQLite. Use `AGENDA_DEV_DB=agenda-dev.sqlite npm run dev` to keep data between restarts.
- `npm test` runs all tests with Node’s built-in test runner.
- `npm run build` embeds the browser assets in the generated Worker at `dist/server/index.js`. When adding an asset needed offline, register it in both `scripts/build.mjs` and `public/sw.js`.

## Coding Style

Use ES modules, two-space indentation, single-quoted JavaScript strings, and semicolons. Use camelCase for functions and variables, as in `groupHeads`. Keep user-facing text in Brazilian Portuguese. Follow the surrounding code for formatting. The project has no configured linter or formatter.

## Testing Guidelines

Place `*.test.js` beside the module under test and use `node:test` with `node:assert/strict`. Run a focused suite with `node --test worker/api.test.js`. Cover retries, conflicting edits, and account isolation when changing sync. For CSV changes, test round trips and verify that a rejected import leaves existing records intact. No coverage threshold is configured.

## Commits and Pull Requests

Follow the initial commit’s short, imperative subject style, as in `Add initial Agenda Virtual app`. In a pull request, describe the behavior change and how you verified it. Link a related issue when applicable and include a screenshot for visible UI changes.
