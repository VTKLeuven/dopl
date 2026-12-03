# Dopl: roadmap

Phases follow §6 of the brief. **Every phase ends with a definition of done:**

- `pnpm typecheck`, `pnpm lint` and `pnpm test` all pass. CI is green, including the migration-drift check.
- Playwright smoke tests cover the phase's main flows.
- Screenshots of every new screen are reviewed against `docs/design/spott-reference.png` and saved to `docs/screenshots/phase-N/`.
- `docs/CHANGELOG.md` has an entry. `CLAUDE.md` and the other docs are updated where things changed.
- Then **stop**: show the screenshots, summarize what's done and what's next, and wait for your go-ahead.

Acceptance criteria are written so they can be checked; each one maps to a test or a screenshot where possible.

---

## Phase 0: Foundations & plan ✅ (approved 2026-09-29)

- [x] Research: Plane (work items, states, views, intake, stickies) and Blinko (notes, tags, to-dos, review), used as inspiration only. Next.js 16.3, Prisma 7 (v7 docs), Better Auth, Hermes Agent (programmatic integration, API server, security, MCP) and Gmail API (push, sync) docs.
- [x] `CLAUDE.md`, `docs/ARCHITECTURE.md`, `docs/DATA_MODEL.md`, `docs/DESIGN_SYSTEM.md`, `docs/ROADMAP.md`, `docs/DECISIONS.md`, `docs/OPEN_QUESTIONS.md`
- [x] Full `packages/db/prisma/schema.prisma`, validated with Prisma 7.10 and migrated on Postgres 17.11 + pgvector. Spikes confirmed:
  - no drift from `COLLATE "C"`, CHECK constraints, the audit trigger or `search.embeddings`
  - HNSW inside `public` _does_ drift, hence D-017
- [x] Your approval + answers to Q-1…Q-4 (2026-09-29), plus two new requirements: Discord webhooks (D-052) and email+password/SSO sign-in (D-050)

---

## Phase 1: Core ✅ (built 2026-09-29, awaiting review)

**Status.** Every section below is built. Screenshots are in `docs/screenshots/phase-1/`; see the CHANGELOG for the summary. Tests: 85 Vitest (unit + integration on real Postgres) and 12 Playwright e2e tests plus the sign-in setup.

Deliberate deviations (recorded in DECISIONS):

- No e2e credential provider; tests sign in with the real password flow (D-055), so the "build fails if the e2e provider is enabled" check is moot.
- Attachments use local disk by default, S3-compatible optional; no Garage in the dev compose file (D-060).
- Email templates are plain functions for now, not React Email (D-059).
- `apps/web` stays on ESLint 9 because `eslint-plugin-react` crashes on ESLint 10 (D-058).

**Not done yet, carried into Phase 2:**

- [ ] Playwright visual baselines (`toHaveScreenshot`) and an axe check on `/dev/ui`
- [ ] A lint rule against raw hex values outside `globals.css`
- [ ] SSO sign-in tested end to end against a local mock OIDC IdP (SSO registration works; the flow is untested)
- [ ] e2e tests for: 2FA enrolment being forced for password-based Admins, the auth rate limit, archive/restore
- [ ] Board swimlanes
- [ ] The 2,000-item scroll trace (virtualization is in place; the trace isn't automated). Folded into the Phase 2 performance pass.

### 1.1 Monorepo scaffold

- The pnpm workspace (`apps/web`, `apps/worker`, `packages/db`, `packages/shared`) with pinned `packageManager` and Node 24 `engines`, and TypeScript 6 strict configs with project references.
- `apps/web` from `create-next-app@16.3`, which writes the Next-managed `AGENTS.md`/`CLAUDE.md` block. The `next.config.ts` flags are per D-005.
- `packages/db`:
  - `prisma.config.ts`, the client with `PrismaPg` and explicit pool settings (D-010), the generated ESM client, and re-exports
  - the init migration, then `*_manual_*` migrations (collations, CHECKs, audit trigger, `search` schema)
- `packages/shared`: zod, uuidv7 helper, fractional keys, query-key factory, and the policy skeleton.
- `apps/worker`: pg-boss 12 boot, schedules registry, `/healthz`, pino logging.
- `docker/compose.dev.yml` (`pgvector/pgvector:pg17`, Garage), a complete and commented `.env.example`, and Dockerfiles for web, worker and migrate.
- Tooling: ESLint 10 flat config (with the restricted-imports and JSX-literal rules), Prettier, Vitest 5 (plus a Postgres test service), Playwright 1.63 (plus `@next/playwright`).
- GitHub Actions: install → typecheck → lint → unit/integration tests → `prisma migrate diff` must be empty → build → e2e smoke → build and push images on `main`.

**Acceptance:**

- A clean clone works with `pnpm i && pnpm db:up && pnpm db:migrate && pnpm db:seed && pnpm dev`, documented in `CLAUDE.md`.
- CI is green. The drift check fails CI when the schema and migrations disagree; this is tested once with a deliberate change.
- A test proves fractional keys order correctly in the database, including keys like `Zz` and `a0`.

### 1.2 Design system foundation

- Tokens in `globals.css` per `DESIGN_SYSTEM.md` §3 and §9. Inter and JetBrains Mono via `next/font`.
- Favicon, apple-touch and PWA icons generated from `assets/brand/dopl-mark.png`. The Dopl logo component.
- Re-themed primitives:
  - Button, SplitButton, Input, Textarea, SearchField
  - Select/Combobox, Checkbox, Radio, Switch, SegmentedControl, Tabs
  - Tooltip (+Kbd), Menu/ContextMenu, Popover, Dialog, Sheet, Toast (sonner)
  - Skeleton, Avatar/AvatarStack/AgentAvatar, Tag pill, Chip, ProgressRing, Banner
  - EmptyState, ErrorState, StateIcon, PriorityIcon, TypeIcon, PropertyPill, DatePicker
- `/dev/ui` shows every component in every state.

**Acceptance:**

- Every §5 component that Phase 1 needs appears on `/dev/ui` in all listed states. Playwright visual baselines are committed.
- No raw hex values outside `globals.css` (lint).
- axe finds no violations on `/dev/ui`.
- Screenshots have been compared to the Spott reference and the differences fixed. The comparison notes are in the phase summary.

### 1.3 App shell

- The canvas, sidebar (logo, search → palette stub, nav, projects, user menu), inset panel, page header (breadcrumb + actions) and toolbar row.
- Responsive drawer below 768 px.
- The static shell plus `<Suspense>` skeletons for session data, following D-005.
- `instant()` tests for Home → Project list and Project → Project.

**Acceptance:**

- Navigating between sidebar destinations shows the new page's shell instantly, with no blank panel and no layout shift. The `instant()` tests pass.
- The shell matches the reference's measurements (§2 of the design system) within ±2 px, checked with an overlay screenshot.

### 1.4 Authentication (invite-only, D-050)

- Better Auth with the Prisma adapter, `generateId: false`, cookie cache, `nextCookies()`, secure cookies and strict auth rate limits (D-051).
- Invites pre-create the user; the `/invite/<token>` acceptance page offers every enabled method. Account linking by verified email.
- **Google** (`disableSignUp`, optional `hd` hint), **email + password** (`disableSignUp`; the invite link doubles as "set password"), **TOTP 2FA** (required for password-based Owners and Admins), **SSO** (`@better-auth/sso`, generic OIDC, `disableImplicitSignUp`, admin-configured) and **magic link** (`disableSignUp`).
- The SSO and 2FA tables are generated with the Better Auth CLI and added to `schema.prisma`.
- `pnpm dopl:bootstrap --email …` creates the workspace, the first Owner and a one-time invite link.
- Emails go through the Mailer: the Workspace SMTP relay in production, logged to the console in dev.
- The sign-in page. `proxy.ts` handles cookie-presence redirects and security headers (D-029 CSP).
- A dev-only e2e credential provider behind `DOPL_E2E=1`, with a build-time guard.
- Audit log entries for sign-in, sign-out, failed domain checks and invites.

**Acceptance:**

- An invited user can accept with Google, a password, SSO (tested against a local mock OIDC IdP) or a magic link, and lands on Home.
- An **uninvited** user is refused by every method, with a generic message and an audit entry. No user row is created.
- A password-based Admin is forced through 2FA enrolment.
- The 6th wrong password within 15 minutes is rate-limited.
- A production build fails if the e2e provider is enabled.

### 1.5 Workspace, projects, members, roles

- The policy module in `@dopl/shared`, with unit tests for every role × action in the ARCHITECTURE §7 matrix, and the server `authorize()` wrapper.
- Workspace settings: general, members (roles, deactivate) and invites (member/guest, with project selection).
- Projects: create (identifier validation, default states including TRIAGE, labels from the palette, types), settings (states CRUD with reassign-on-delete, labels, types, members and roles, visibility, `guestsCanViewProject`), archive and restore.
- The `withMutation` helper: Activity plus a `realtime_events` row in every mutation transaction.

**Acceptance:**

- A policy test matrix covers 100% of actions × roles.
- A guest cannot load any project URL they're not a member of: they get a 404, not a 403, to avoid leaking that it exists. There's an e2e test for this.
- Renaming a project identifier keeps old `#OLD-12` references resolving.

### 1.6 Work items

- Services: create (the sequence counter, a `sortKey` at the end of the group), update every field, sub-items (with cycle check and counters), relations (blocks/blocked by/relates/duplicate), links, attachments (BlobStore `local` + `s3` drivers, presign, confirm), subscribers (auto rules), archive/restore, soft delete/undo.
- The create dialog: all fields, prefilled from the current view's filters, `⌘⇧Enter` create-and-continue, and pasting N lines offers "Create N items".
- Copy link and copy identifier.

**Acceptance:**

- Every mutation writes Activity (tested) and a realtime outbox row (tested).
- Pasting 10 lines creates 10 items in one transaction, with consecutive sequences and one grouped activity batch.
- An attachment over the size limit is rejected at presign time and again on confirm.
- Undoing a delete within 5 s restores the item with the same identifier.

### 1.7 List and board views

- The RSC first page flows into TanStack Query hydration (D-009). Optimistic mutations with rollback.
- **List:**
  - group by state, priority, assignee, label or type
  - order by manual, priority, due, created or updated
  - collapsible groups, virtualized rows, comfortable and compact density
  - inline PropertyPill editing
- **Board:**
  - columns by the group-by field
  - dnd-kit drag within a column (fractional key) and across columns (changes the grouped property; handles many-to-many fields)
  - optional swimlanes
  - keyboard drag
- Basic shortcut registry: `J`/`K`, `Enter`, `X`, `A`, `S`, `P`, `L`, `D`, `C`, `Esc`, with tooltips showing the keys.

**Acceptance:**

- **Done items are hidden by default** in every project view, with a "Done hidden · N" chip and `⇧H` to toggle. The board shows the Done and Cancelled columns collapsed with counts, and the choice survives a reload (D-053, Plane pain point #3).
- Changing a property inline updates list, board and peek instantly (optimistic), even with the network throttled to Slow 3G. A server failure rolls back and shows a toast.
- Dragging a card to another column changes its state and keeps its position after a reload.
- 2,000 items in one project scroll smoothly: no dropped frames in a Playwright trace, and fewer than 60 row DOM nodes are mounted.
- Every shortcut above works and is shown in its tooltip.

### 1.8 Peek panel and detail page

- Peek (`?peek=`) and the full page (`/{ws}/i/INFRA-42`) share the same layout: title, description (Tiptap with `@` mentions and `#` item refs), properties, sub-items, relations, attachments and the timeline (comments + activity).
- Comments: create, edit, delete (undo), reactions and mentions. Mentioned users are subscribed; their notifications are stored now and surfaced in Phase 4.

**Acceptance:**

- Peek opens instantly from a list row using cached data, loads the rest, and `J`/`K` moves between items.
- `#INFRA-4` autocompletes and renders a chip with a hover card. `@ann` autocompletes and stores a mention node.
- Timeline order is stable, and activity lines read naturally ("Ann changed priority from Low to High · 2h").

### 1.9 Seed data

- A deterministic seed per DATA_MODEL §9: about 300 items across 5 projects, members, guests, the agent user, labels, relations, comments and activity.

**Acceptance:** `pnpm db:seed` produces identical data on every run, so screenshots are stable.

### 1.10 Phase 1 wrap-up

- Playwright smoke: sign in → create an item → edit it inline → drag it on the board → open peek → comment → archive and restore.
- Screenshot review against the reference. CHANGELOG entry. **Stop for review.**

---

## Phase 2: Views ✅ (built 2026-09-29, awaiting review)

**Status.** Every item below is built, and so is the realtime transport (Q-9). Screenshots are in `docs/screenshots/phase-2/`; the CHANGELOG has the summary; decisions D-062 to D-070 record the choices. Tests: 124 Vitest (including every filter field × operator against Postgres) and 21 Playwright tests plus setup. `pnpm perf` runs the 50k-item benchmark.

Where it differs from the plan below:

- **Performance (item 10):** filtered views and lists up to 2,000 rows are well under 50 ms. Unfiltered lists of 3–5k rows take 40–70 ms because returning rows costs about 12 µs each, so they get a linear budget, and lists are capped at 10,000 rows per project and 2,000 across projects (D-062).
- **Calendar keyboard:** Shift+arrows move the focused item by a day or a week, instead of dnd-kit's Space-pick-up (D-067).
- **Realtime:** one stream per tab, no BroadcastChannel leader yet; changed fields don't flash yet (D-063).

**Not done yet, carried forward:**

- [ ] Table acceptance measurements (10,000 rows at 60 fps, the React Profiler check). Rows are virtualized and memoized, but the check isn't automated.
- [ ] Shortcuts from the keyboard map that have no handler yet: `T` type, `E` edit title, `M` comment in peek, `[` toggle the sidebar (`Q` quick note came with Phase 5)
- [ ] Creating items from a cross-project view (needs a project picker in the create dialog)
- [ ] Old identifiers of moved items don't redirect (Q-23)
- [ ] Everything still open from Phase 1 (visual baselines, axe, the mock-OIDC SSO test)

1. **Table view:** TanStack Table v9 + Virtual, every cell inline-editable, resizable and reorderable columns (saved per view), a pinned first column, keyboard grid navigation, and sort by header click.
   _Accept:_ 10,000 rows scroll at 60 fps and editing a cell never re-renders other rows (React Profiler check).
2. **Calendar:** month and week views, a due/start date toggle, drag to reschedule (optimistic), and an unscheduled tray you can drag from.
   _Accept:_ rescheduling by keyboard works; items dated outside the grid appear in the "+N" overflow.
3. **Timeline (Gantt):** bars from start to due date, drag to move and resize (with snapping), dependency arrows from BLOCKS relations with conflict colouring, week/month/quarter zoom, a today line, and a virtualized row list.
   _Accept:_ dragging a bar updates both dates atomically; arrows follow bars while dragging.
4. **Display options:** group, sub-group, order, show sub-items, show empty groups, property visibility and density, all persisted in `ViewPreference`.
5. **Filter builder:** the AST editor (rules, AND/OR, nested groups), quick filters, dynamic values (`me`, `today`…), the compiler with a unit test for every field × operator, and URL state via nuqs.
6. **Saved views:** personal and shared; project and workspace (cross-project) views; favourites in the sidebar; "Save as view" from any unsaved state; lock views.
7. **⌘K palette:** navigation, search (trigram) across items, projects and people, every action ("Change priority of INFRA-42 to High"), recents, and nested pages.
8. **Keyboard:** the full registry, a `?` overlay, and hints in menus and tooltips.
9. **Bulk actions:** multi-select (`X`, `⇧`-click, `⌘A`), then a floating action bar (state, priority, assignees, labels, type, move project, archive, delete). One batch, one undo.
10. **Performance pass:** seed 50,000 items and `EXPLAIN ANALYZE` every view query, adding indexes as needed.
    _Accept:_ p95 under 50 ms at 50k items.

> **Proposed sequencing change (Q-9):** build the realtime transport (SSE + LISTEN/NOTIFY) at the end of Phase 2 instead of Phase 4. The outbox rows exist from Phase 1, so only the transport remains. Multi-user views without live updates feel broken, and the brief lists "realtime updates without refresh" as a core principle. Notifications and chat would stay in Phase 4.

---

## Phase 3: Intake ✅ (built 2026-09-29, awaiting review)

**Status.** Every item below is built except email-to-intake, which needs a connected mailbox (Phase 7) or a forwarding address. The CHANGELOG has the summary; decisions D-071 to D-079 record the choices.

Where it differs from the plan below:

- **Embeds (item 5):** forms can be framed by any site; the allowed-sites list is enforced on submit instead of with a per-form `frame-ancestors` header (D-071).
- **Uploads (item 6):** files go through the app (multipart) instead of presigned PUTs, quarantined per submission until it commits (D-073).
- **Status page (item 10):** the token stays in the URL (no cookie swap), with `Referrer-Policy: no-referrer` (D-072).
- **Notifications:** written in the mutation through one `notify()` helper instead of a fan-out job (D-076).

**Not done yet, carried forward:**

- [ ] Email-to-intake (after Phase 7's mailbox, or a forwarding address)
- [ ] Deleting the bytes of abandoned quarantined uploads (rows are pruned; the worker has no storage client yet)
- [ ] Turnstile tested against real keys (the code path is unit-reachable but unverified end to end)
- [ ] Contact pages list email threads (Phase 7)
- [ ] An e2e check of the Discord post itself (covered by the worker's delivery tests with a fake Discord)

1. **Triage queue:** tabs for Pending, Snoozed, Accepted, Declined and Duplicates. A list and peek with a triage bar: accept (pick state, assignee, labels), decline (reason, notify), duplicate (search and link), snooze (presets). Shortcuts `Y`, `N`, `U`, `Z`.
2. **Guest submissions in-app:** a "New request" form for guests, a "My requests" list, and a guest-safe peek showing only PUBLIC comments and the public status.
3. **Form builder:** fields (short/long text, select, multi-select, date, file, email, checkbox), required/optional, help text, mapping to work-item fields or custom fields, reordering, a live preview, publish/unpublish, the slug, and settings (defaults, notifications, Turnstile, embed origins, limits).
4. **Public form `/f/[slug]`:** a cached static shell, the success state, and embed mode.
5. **Embeds:** an `<iframe>` snippet and `embed.js` (floating button + modal, postMessage resize/close), both generated with copy buttons on the settings page.
6. **Uploads:** presign, quarantine until submission, size, type and count limits.
7. **Spam protection:** honeypot, minimum fill time, per-IP and per-email rate limits, optional Turnstile, and blocking contacts.
8. **Contacts:** list and detail (submissions, and later threads), merge duplicates, block.
9. **Emails:** the Mailer with the chosen provider (Q-3), the outbox, templates (confirmation, accepted, declined, duplicate, reply notification) and the status-page magic link.
10. **Status page `/s/[token]`:** public status, PUBLIC comments, replies (which become comments from the contact) and attachments.
11. **Discord webhooks (D-052):** Settings → Integrations (add webhook, choose events, projects and whether to include content, send a test message, delivery log with redeliver). The worker's `webhook.deliver` job handles coalescing, 429 handling and auto-disable. Events: `work_item.created`, `state_changed`, `completed`, `assigned`, `intake.submitted`, `intake.accepted`.

**Accept:**

- A Discord test message arrives. A new intake submission posts one embed with no mentions resolved, and five quick edits to one item produce one message.
- A form submitted from an embed on a test HTML page (a different origin) appears in the triage queue.
- The confirmation email arrives (captured by the test mailer) and its link opens the status page.
- A contact's reply appears on the item as a PUBLIC comment. Internal comments never appear on the status page (test).
- The 21st submission from one IP within 10 minutes gets 429.
- An attachment over the limit is rejected.
- Accepting assigns the next `INFRA-n`. Declining never uses up a number.

---

## Phase 4: Inbox & messages ✅ (built 2026-09-29, awaiting review)

**Status.** Everything below is built. The SSE endpoint, LISTEN, replay and fan-out came in Phase 2 (Q-9); this phase added the leader tab, ephemeral events, channel topics and the inbox/messages cache mapping. The CHANGELOG has the summary; decisions D-080 to D-091 record the choices. All five acceptance checks are covered by Playwright (`inbox.spec.ts`, `messages.spec.ts`).

Where it differs from the plan below:

- **Guests** get no team chat at all, not even DMs (D-080, Q-27).
- **Thread replies** are counted per thread (followers + the Inbox), not in the channel's unread count (D-082).
- **Notifications** are written in the mutation through `notify()`; the `notifications.fanout` job isn't used (D-076).
- **Email** for notifications is a 10-minute digest, off by default per type (D-087, Q-26).

**Not done yet, carried forward:**

- [ ] Flashing changed fields on realtime updates (DESIGN_SYSTEM §7.2)
- [ ] Per-channel mute and `notifyLevel`
- [ ] Per-project notification preferences in the UI (the data model, `notify()` and the digest already honour project rows)
- [ ] `DUE_SOON` notifications (no job produces them yet)
- [ ] Chat search, image previews (attachments show as file chips) and a full emoji picker (six quick reactions for now)
- [ ] `?msg=` only jumps to a message within the loaded pages
- [ ] Chat seed data, `/dev/ui` sections for inbox and chat, and screenshots of the mobile layouts (built, not captured)
- [ ] Agent replies in DMs (Phase 8)

1. **Realtime** (unless Q-9 moves it earlier):
   - the `/api/realtime` SSE endpoint
   - a single LISTEN connection with reconnect
   - the permission-filtered fan-out
   - `Last-Event-ID` replay with a resync fallback
   - a BroadcastChannel leader tab
   - the event → query-cache mapping for every view
   - Caddy `flush_interval -1` documented
2. **Notifications:**
   - the fan-out job: mentions, assignments, state changes on subscribed items, comments, intake submissions, agent approvals and email assignments
   - grouping by `groupKey`
   - preferences
   - email digests
3. **Inbox UI:** list and reader, filters by type, read/unread, archive, snooze, bulk actions, and realtime badge counts in the sidebar and tab title.
4. **Messages:**
   - project channels (auto-created), custom channels and DMs (including DMs with the agent, which gets real replies in Phase 8)
   - threads, mentions, reactions, attachments
   - `#INFRA-42` rich previews
   - "Create work item from message", which creates a CREATED_FROM reference shown on the item's timeline
   - unread tracking and typing indicators

**Accept:**

- Two browsers: a change in one appears in the other within 1 s. After killing the network for 30 s and restoring it, missed events are replayed with no full reload.
- A mention shows up in the Inbox within 1 s, with its badge.
- Unread counts are correct across tabs.
- Typing indicators disappear within 5 s of stopping.

---

## Phase 5: Notes & My Work ✅ (built 2026-09-29, awaiting review)

**Status.** Items 1–9 are built; 5b waits on Q-6. The CHANGELOG has the summary; decisions D-092 to D-098 record the choices. All four acceptance checks are covered by Playwright (`notes.spec.ts`), plus `Q` from another page.

Where it differs from the plan below:

- **Daily review** is computed on read, a deterministic weighted sample per user and day, instead of a `notes.review` job (D-096).
- **Sharing:** shared and attached notes are read-only for everyone but the owner (Q-29). Attached notes are listed on the item in a Notes section; the item's timeline shows the note it was converted from (D-093).
- **Search** is a trigram-indexed `ILIKE` over the notes' plain text (D-016), not Postgres full-text ranking.

**Not done yet, carried forward:**

- [ ] 5b: embeddings, semantic search, "Ask my notes" and AI tag suggestions (Q-6)
- [ ] Mobile layout of Home's "Assigned to me" rows (Phase 1's list is tight below 400 px)
- [ ] Relative times on pre-Phase 5 screens can still mismatch at hydration when a minute rolls over (D-098)

1. **Quick capture:** the global `Q` shortcut and the capture bar on Home. Saving is instant (optimistic), with markdown shortcuts.
2. **Notes grid:** masonry, colours, pinning, inline editing, archive, trash.
3. **Tags:** inline `#tags` including nested ones, parsed on save, a tag tree in the sidebar, and rename/merge.
4. **To-dos:** checkboxes in notes, the `NoteTodo` projection, a "My to-dos" list across notes (toggle, due date), and converting a line to a work item with a link back.
5. **Sharing:** private, team, or attached to a project or work item (visible on the item's timeline).
6. **Convert a note** to a work item, keeping the link back.
7. **Daily review:** the resurfacing set with keep/archive/snooze/convert and a spaced-interval schedule.
8. **Search:** trigram full-text across notes.
9. **Home / My Work:** today's focus, my items by due date, my to-dos, recent notes, a calendar strip and an inbox summary.
10. **5b, after Q-6 (embeddings):** `search.embeddings` indexing, semantic search, "Ask my notes" (the local LLM with citations) and AI tag suggestions.

**Accept:**

- Capturing a note takes less than 100 ms to appear.
- Toggling a to-do in "My to-dos" updates the note card in place (same node).
- `#infra/proxmox` shows up under `infra › proxmox` in the tree.
- Converting a checkbox line creates an item and strikes the line through with an `#INFRA-n` chip.

---

## Phase 6: Analytics ✅ (built 2026-09-29, awaiting review)

**Status.** Items 1–5 are built, except the email metrics, which need Phase 7's mailbox. The CHANGELOG has the summary; decisions D-099 to D-106 record the choices. The acceptance checks are covered by Vitest (hand-computed fixtures for every metric) and Playwright (`analytics.spec.ts`: loading, empty and error states).

Where it differs from the plan below:

- **Metrics engine:** rows are loaded with the policy scope, the filter and the window, then aggregated in TypeScript (D-100), instead of SQL per metric.
- **Default dashboards** are defined in code and read-only; "Duplicate" makes an editable copy (D-101).
- **Grid layout** is an ordered list with widths on a 12-column grid (drag to reorder, resize from the menu), not free x/y placement (D-102).
- **The fixtures** are built in the tests (fixed items and dates, computed by hand), not taken from the random dev seed.
- **Series colours:** a different order than DESIGN_SYSTEM §6, which failed the colour-blind check (D-099).

**Not done yet, carried forward:**

- [ ] Email first-response and resolution metrics (the data exists since Phase 7; carried forward there)
- [ ] Keyboard reordering for a widget alone on the last row (the pointer works; D-106)
- [ ] Dashboards scoped to one project are listed with the others in Analytics, not on the project's page
- [x] Dark-mode chart colours (D-147: the series colours read on both grounds; axes and grid use tokens)

1. **Metrics engine:** SQL per metric with policy scoping:
   - created vs. completed over time
   - open items by state, priority, assignee, label and type
   - throughput
   - cycle time (`startedAt → completedAt`) and lead time (`createdAt → completedAt`), as p50 and p85
   - overdue items
   - intake volume and time-to-triage
   - email first-response and resolution time (populated once Phase 7 data exists)
2. **Nightly `project_daily_stats`** for the "over time" state distributions.
3. **Default dashboards** per project and for the workspace.
4. **Chart builder:** metric × x-axis × segment + filters, with a chart type and live preview. Save to a dashboard, lay it out on a grid, and share it.
5. Charts styled per DESIGN_SYSTEM §6.

**Accept:** Metric results on the seed data match hand-computed fixtures in the tests, and every chart renders its empty, loading and error states.

---

## Phase 7: Shared mailbox ✅ (built 2026-09-29, awaiting review)

**Status.** 7a and 7b are built, except the optional Gmail label mirroring. It was built and tested against a file-backed fake Gmail (D-111); no real mailbox is connected yet (Q-16, Q-20). The CHANGELOG has the summary; decisions D-107 to D-114 record the choices. Every acceptance check is covered: Playwright (`mail.spec.ts`: arrival within 10 s, the inert HTML email, views, promote with a live follow-up on the timeline, notes and replies), worker integration tests (404 resync without duplicates, connection test, send), `deploy.test.ts` (no Google credentials in the web container) and the Discord renderer tests (`@everyone` pings nobody).

Where it differs from the plan below:

- **Pub/Sub** is pulled over REST in a long-poll loop, not the streaming gRPC client (D-108).
- **The email frame's height** is estimated from the text, with "Show more" for long emails; a sandbox without scripts or same-origin can't be measured (D-109).
- **Collision presence** is ephemeral, like typing in chat: nothing is stored (D-112).
- **Labels** on threads are the workspace's labels, the same as on items, not Gmail labels.
- **Contacts:** each thread links to the person on the other side (the sender of inbound mail, or the first outside recipient of the team's own), who becomes a contact. Mail from a blocked contact is kept but marked ignored.

**Not done yet, carried forward:**

- [ ] Gmail label mirroring (`Dopl/Solved`…; off by default per Q-16)
- [ ] "Load remote images" in the reader (they stay hidden; needs an image proxy so the sender can't track opens)
- [ ] Inline `cid:` images (shown as attachments)
- [ ] Email-to-intake (Phase 3 carry-over): a mailbox or a rule that turns mail into triage requests
- [ ] Email first-response and resolution metrics in Analytics (Phase 6 carry-over; `firstResponseAt` and `solvedAt` are recorded)
- [ ] Tested against a real Google Workspace mailbox (needs Q-16 and Q-20)

**7a: Read and collaborate**

1. An admin setup guide in the docs:
   - GCP project, service account, domain-wide delegation client id and scopes
   - Pub/Sub topic and pull subscription, and the publisher role for `gmail-api-push@system.gserviceaccount.com`
   - routing a Google Group to a real mailbox
2. Mailbox connect UI: a connection test (DWD token, label list), backfill settings and members.
3. Worker: backfill (resumable), streaming Pub/Sub pull, `history.list` sync, 404 → full resync, daily watch renewal, 5-minute polling fallback, sync logs and a status page.
4. Mail UI: views (Unassigned, Mine, Open, Snoozed, Solved, All), the thread reader (sandboxed iframe, remote images blocked, lazy attachments), internal comments with mentions, assign, status, snooze, labels, and collision presence.
5. Promote to a work item, or link to an existing one. New replies then flow onto the item's timeline.
6. Senders become or link to Contacts. Optional Gmail label mirroring.

**7b: Replying**

- Add the `gmail.send` scope, the composer (Tiptap → HTML + text), sending in the thread (`threadId`, `In-Reply-To`, `References`), send-as the mailbox or group alias, and sent status/errors.

**Accept:**

- A new email to the connected mailbox appears in Dopl within 10 s. Pub/Sub latency is typically about 1–5 s.
- Deleting `historyId` history (simulated 404) triggers a resync with no duplicates.
- An HTML email containing `<script>` and `onerror` handlers renders inert. A test checks that the iframe sandbox has no `allow-scripts`.
- Promoting a thread shows it on the item, and a follow-up reply appears on the item's timeline.
- The web container has no Google credentials, verified by inspecting env and mounts in a test.
- The Discord webhook posts new threads and messages (`email_thread.created`, `email_message.received`) for the selected mailboxes. An email subject containing `@everyone` pings nobody.

---

## Phase 8: AI teammate ✅ (built 2026-09-29, awaiting review)

**Status.** Everything below is built. It was built and tested against a fake Hermes and a fake SSH executor (D-121); connecting the real Hermes and Warpgate follows `docs/ops/agent-setup.md` (Q-7, Q-17 and Q-18 are answered). The CHANGELOG has the summary; decisions D-115 to D-124 record the choices. Every red-team check is covered by a test:

| #   | Check                                                  | Where                                                                                                       |
| --- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| 1   | Injected email → `docker ps` needs approval            | `apps/web/src/server/agent/agent.test.ts` (through `/api/mcp` with a real token)                            |
| 2   | Unlisted host refused, no SSH attempt                  | `agent.test.ts` (no step host, no `agent.exec` job), `domain/agent.test.ts`                                 |
| 3   | DENY blocks even after approval                        | `apps/worker/src/agent/jobs.test.ts`, `agent.test.ts`, `domain/agent.test.ts`, e2e `agent.spec.ts`          |
| 4   | Pause stops a run within 5 s, cancels approvals, tools | `jobs.test.ts` (run and SSH channel), `agent.test.ts`                                                       |
| 5   | Exact command and host, logged with who and when       | `agent.test.ts`, e2e `agent.spec.ts`                                                                        |
| 6   | The SSH key only in the worker                         | `deploy.test.ts` (compose mounts, env templates, the web refuses `AGENT_SSH_KEY_FILE`, `HERMES_API_KEY`, …) |
| 7   | A finished run's token is rejected                     | `agent.test.ts`                                                                                             |
| 8   | A worker restart reconciles via `GET /v1/runs/{id}`    | `jobs.test.ts`                                                                                              |

Where it differs from the plan below:

- **Hermes' API** differs in a few names from what D-030 assumed (capability flags, `session_id` in the body, the approval body); D-115 has the verified shape.
- **The agent page** (`/<ws>/agent`) is new: approvals waiting for someone and recent runs, with the Pause switch; each run has its own page.
- **"Approves Dopl"** is a per-member switch in Settings → Members; admins always can.

**Not done yet, carried forward:**

- [ ] Tested against a real Hermes and Warpgate (needs the services; the adapter is tested against the fake over real HTTP/SSE)
- [ ] Discord posts for `agent.approval_requested` (the event exists; the renderer doesn't handle approvals yet)
- [ ] Keyboard shortcuts for approvals (`⌘⇧Y` / `⌘⇧N`, DESIGN_SYSTEM §8)
- [ ] More than one concurrent run per agent (D-034 keeps it at one)

1. **Agent member:** a `User(kind = AGENT)`, `AgentProfile` settings (runtime URL, key env name, model, instructions, timeouts), a status pill, and the global **Pause** switch.
2. **Runtime:** the `AgentRuntime` interface and the `HermesRuntime` adapter (Runs API, SSE event mapping, idempotency, stop, status reconciliation after restarts), plus a connectivity and capabilities check in settings.
3. **Dopl MCP server:** `/api/mcp` Streamable HTTP, `ApiToken` (MCP) management, per-run tokens, scopes and project limits, the tools from D-032, and an Activity record for every write.
4. **Triggers:** `@Dopl` in comments and chat, DMs, and assignment (with a confirm step for untrusted items). A context builder that includes trusted content only, per D-033.
5. **Run UI:** runs on the item timeline and in DMs; live streamed messages, tool calls and command output; Stop; and the final result as a comment or message.
6. **Infrastructure:**
   - the host allowlist UI (Warpgate target, environment, always-approve) and command rules UI (ALLOW_READONLY/DENY, with a tester)
   - `infra_exec`/`infra_wait`
   - the worker's SSH executor via Warpgate with output streaming, redaction and hard timeouts
7. **Approvals:** `AgentApproval` cards (exact command, host and environment, agent's reason, risk flags), the Inbox and realtime, a mobile-friendly layout, expiry, and Hermes `approval.request` bridging (once/deny only).
8. **Taint tracking**, the untrusted banner, and "Mark as reviewed" for admins.
9. **Audit:** the audit log UI with filters and CSV/JSON export.
10. **Ops guide:** Hermes configuration (API server bind/key, terminal toolset disabled, `approvals.mode: manual`, the Dopl MCP entry with `timeout: 900`) and the Warpgate user, key and roles.

**Accept, as red-team tests:**

1. An injected instruction in an email → the agent reads it via `get_email_thread` → even an allowlisted `docker ps` then requires approval.
2. A command on a host that isn't allowlisted is refused, and no SSH connection is attempted.
3. A DENY rule blocks a command even after approval.
4. Pause stops a running run within 5 s, cancels pending approvals, and refuses further tool calls.
5. Every approval shows the exact command and host, and is logged with who approved it and when.
6. The SSH key exists only in the worker container.
7. A run token from a finished run is rejected.
8. A worker restart during a run reconciles its status via `GET /v1/runs/{id}`.

## Phase 9: Code agents ✅ (built 2026-12-01, awaiting review)

**Status.** Built on `claude/phase-9` and tested against the worker's fake Hermes and signed fake GitHub webhooks; no real GitHub App or Claude-backed agent yet (Q-30 to Q-32). Decisions D-152 to D-155; the setup is `docs/ops/code-agents.md`.

**Goal:** a ticket from a feedback form (or one a member hands over) is fixed by a team member's Hermes agent or the shared one (Seppe) with Claude, which opens a pull request on the right repository; the team reviews and merges it on GitHub, and Dopl keeps the item in step.

1. **Code agents** (D-152): several Hermes agents with an owner or shared, each with its own code token; Settings → Code agents (add/edit, switch, connection check, tokens, Hermes snippet). The AI teammate's screens stay about the general agent.
2. **Repositories and project code settings** (D-153): repositories with base branch, setup/test commands and notes; per project linked repositories with a default, a pinned agent, and "move items with their pull requests" with chosen review/done states.
3. **Code runs:** a prompt with the ticket (untrusted-wrapped), form answers, team comments, the repository and the branch; code-run instructions in the worker; routing (project agent → lead's → shared → any); assignment, @mention and ⋯ → Fix with code agent; hand-over on a usage limit.
4. **MCP gating:** in a code run only `get_work_item`, `add_comment` on its own ticket, `report_pull_request` (accepts a request in triage) and `report_no_fix`; no per-write approvals.
5. **GitHub webhook** at `/api/webhooks/github` (signed): pull requests linked by branch or identifier, state, checks and review kept, item states moved, `PULL_REQUEST_READY` notifications.
6. **Follow-ups** (D-154): a trusted changes-requested review or failed checks on the current head start a run on the same branch, at most 3 per pull request.
7. **Auto-fix per form** (D-155): on/off, repository, daily limit; skipped runs recorded with the reason.
8. **Item UI:** pull request cards (state, checks, review, diff, agent), the branch on code run cards, "No code change" with the agent's reason, activity lines for pull request events.

**Accepted by tests:**

| Check                                                                                                      | Where                                                |
| ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Auto-fix routes to the lead's agent, falls back to the shared one, respects the daily limit and the switch | `apps/web/src/server/code/code.test.ts`              |
| A code run reads and comments on its own ticket only, can't use other tools, needs no approvals            | `code.test.ts` (through `/api/mcp` with real tokens) |
| `code:report` is refused on general tokens and outside code runs                                           | `code.test.ts`                                       |
| `report_pull_request` accepts the request, links the PR, moves the item to review, notifies the lead       | `code.test.ts`                                       |
| Unsigned or wrongly signed webhooks are refused; unknown repositories ignored                              | `code.test.ts`                                       |
| Merge completes the item; a person's PR links by identifier                                                | `code.test.ts`                                       |
| Follow-ups only for trusted reviewers and the current head, never stacked, capped at 3                     | `code.test.ts`                                       |
| A usage-limit failure is handed over once, other failures aren't                                           | `apps/worker/src/agent/jobs.test.ts`                 |
| Branch names, URL parsing, routing, state targets                                                          | `packages/shared/src/domain/code.test.ts`            |
| Form request → code run → fake PR → item in review; a question → "No code change"                          | e2e `apps/web/e2e/code.spec.ts`                      |

**Not done yet, carried forward:**

- [ ] Run against a real GitHub App, a real Hermes code profile and Claude Code (Q-30, Q-32)
- [ ] A sandbox image for code runs (`docker/code-runner/`), so each agent's server doesn't have to build its own
- [ ] A cheap triage model before auto-fix (Q-33)
- [ ] Discord posts for pull request events
- [ ] Pull requests in views and analytics (a "has open PR" filter, time to merge)
- [ ] A project with several repositories picks one per ticket (today: the form's choice, else the default)
- [ ] Dev-only hydration warning on Settings → Code agents from Radix Switch's hidden input (no visible effect)
