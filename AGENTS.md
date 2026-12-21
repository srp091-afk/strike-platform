<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Localization (i18n) Rules

- Platform UI supports `ru`, `en`, and `sk` via `src/lib/i18n/`. See `src/lib/i18n/README.md` for details.
- For every new UI string in localized modules (`App Shell`, `/settings`, `/crm`, `/chats`), add keys simultaneously to `src/lib/i18n/dictionaries/ru.ts`, `en.ts`, and `sk.ts` with matching `{placeholder}` tokens.
- Always tie `profiles.locale` to `auth.uid()` (current authenticated user), NEVER to `effectiveUserId` of a delegated workspace.
- Never import `next/headers` in `src/lib/i18n/index.ts`; keep cookie/server logic in `src/lib/i18n/server.ts` and inside `<Suspense>`.
- Keep `src/lib/i18n/__tests__/dictionaries.test.ts` green after any dictionary edit.
