# Setting up code agents (Phase 9)

A code agent is a Hermes agent that **fixes tickets in code**. It clones a repository, has Claude Code make the change and run the tests, pushes a branch, opens a pull request, and tells Dopl. The team reviews the pull request on GitHub; **nothing merges without a person**. Code agents are separate from the AI teammate (Phase 8): they never get `infra_exec`, hosts or infrastructure tokens (D-152).

The flow:

```
form submission ─► Dopl (auto-fix on the form) ─► code run ─► Hermes (owner's server)
                                                                 │ clone, Claude Code, tests
                                                                 ▼
GitHub ◄──────── push branch dopl/<item>-<slug>, open PR ────────┘
  │ webhook (signed)                                    report_pull_request (MCP)
  ▼                                                               │
Dopl: links the PR to the item, moves it to In review ◄──────────┘
  review "changes requested" / failed checks ─► follow-up run on the same branch (max 3)
  merged ─► item Done, the submitter gets the "done" email
```

Who gets a ticket: the project's chosen code agent; otherwise the agent owned by the **project lead**; otherwise a **shared** agent (Seppe); otherwise any active one. If an owner's agent fails with a usage limit, the run is handed over once to another agent, the shared one first.

## 1. GitHub

Dopl holds **no GitHub credentials**. The agents push and open pull requests with their own GitHub App installation token; Dopl only receives webhooks.

### 1.1 A GitHub App for the agents

On the `VTKLeuven` organisation: Settings → Developer settings → GitHub Apps → New.

- **Name:** e.g. `vtk-dopl-agents`. Its bot (`vtk-dopl-agents[bot]`) is the author of every agent commit and pull request.
- **Repository permissions:** Contents **read & write**, Pull requests **read & write**, Metadata read, Checks **read**. Nothing else. In particular **no Workflows permission**: without it the agent can't change `.github/workflows`, so it can't edit CI to make its own change pass or to read secrets.
- **Webhook:** off for the App (Dopl's webhook is set separately below, so the App's key never has to be shared with Dopl).
- Install it on **only the repositories** agents may work on.
- Generate a private key. It goes on the agents' servers (§2), never into Dopl.

Each agent's sandbox mints a short-lived installation token from that key per run (`gh` with `GH_TOKEN`, or a small script using the App id, installation id and key). The token lasts an hour and only covers the installed repositories.

### 1.2 Protect the base branch

For every repository an agent may work on, a branch ruleset on `main` (or the base branch):

- Require a pull request with **at least 1 approving review**, and **dismiss stale approvals** when new commits are pushed.
- Require the **status checks** to pass (the test workflow).
- **Block force pushes** and deletion.
- Leave the App out of the bypass list.
- Optional: a `CODEOWNERS` file so the right person is asked to review.

Agents are also told never to merge. The ruleset is what enforces it.

### 1.3 Dopl's webhook

1. Generate a secret (`openssl rand -hex 32`) and set it as `GITHUB_WEBHOOK_SECRET` in the **web**'s env (`web.env` in production). Restart the web.
2. On the organisation (or each repository): Settings → Webhooks → Add:
   - **Payload URL:** `https://dopl.vtk.be/api/webhooks/github` (Settings → Code agents shows it with a copy button)
   - **Content type:** `application/json`
   - **Secret:** the same value
   - **Events:** Pull requests, Pull request reviews, Check suites
3. GitHub sends a `ping`; the delivery should show `200`.

Without the secret the endpoint answers 404 and Dopl only knows what agents report themselves. Deliveries with a bad signature are refused (401) and rate-limited.

Dopl acts only on repositories added under Settings → Code agents → Repositories. Others are acknowledged and ignored. A changes-requested review only starts a follow-up when it comes from an owner, member or collaborator of the repository.

## 2. Each agent's server

Every team member runs Hermes on their own server; the team's shared agent, **Seppe**, runs on the AI server. A code agent needs its **own Hermes profile** (a separate API server port, config and key) next to the AI teammate's profile, because it has the opposite tool setup: terminal tools on, inside a sandbox, and no infra tokens.

### 2.1 The sandbox

Each run gets a fresh container with only:

- `git`, `gh`, Node/pnpm (or what the repositories need), and **Claude Code**
- the GitHub App's installation token for that run (§1.1)
- the Claude login or API key (§2.3)

The container has **no** Dopl infra token, no SSH keys, no Warpgate access, and no access to the host's Docker socket. Network: GitHub, the package registries, Anthropic's API and Dopl's `/api/mcp`. Discard it when the run ends.

### 2.2 Hermes profile

```
# ~/.hermes/profiles/code/.env
API_SERVER_ENABLED=true
API_SERVER_HOST=10.0.0.5          # a private interface
API_SERVER_PORT=8652              # not the AI teammate's port
API_SERVER_KEY=<32+ random chars> # goes into Dopl's worker.env (§3)
```

```yaml
# ~/.hermes/profiles/code/config.yaml
mcp_servers:
  dopl:
    url: "https://dopl.vtk.be/api/mcp"
    headers:
      Authorization: "Bearer <this agent's code token>" # Settings → Code agents → Create token
    timeout: 900
# Terminal tools on, but only inside the per-run container (§2.1).
# Check the current Hermes docs for the sandbox backend's exact keys.
```

The run's instructions (built by Dopl) give the repository, the base branch, the branch to push, the setup and test commands, and the ticket. They tell the agent to use Claude Code headless for the change (`claude -p "<task>" --permission-mode acceptEdits`, inside the clone), run the tests, push, open the pull request with `gh pr create`, and call `report_pull_request`. If the ticket isn't a code problem, the agent calls `report_no_fix` with a reason and changes nothing.

### 2.3 Claude: subscriptions and keys

- **Personal agents** (Bram's, Chloé's, …) may use their owner's Claude subscription through Claude Code, as long as that use fits Anthropic's terms for that plan. Check the current terms before relying on it for automation. When the plan's usage limit is hit, the run fails with a usage-limit error and Dopl hands the ticket over once to another agent (the shared one first).
- **Seppe** (shared, unattended, used for everyone) should use an **Anthropic API key** from a team account, not someone's personal subscription. Set a monthly spend limit on that key.
- Ticket text and repository code go to Anthropic when Claude works on them. Don't turn on auto-fix for forms where people send personal data (D-155).

## 3. Dopl

1. **Settings → Code agents → Add code agent** for each agent:
   - name (Seppe, "Bram's agent", …)
   - **owner**: the member whose server and Claude account it uses, or "Shared"
   - **Hermes API URL** (`http://10.0.0.5:8652`), reachable from Dopl's worker
   - **API key variable**, e.g. `SEPPE_HERMES_API_KEY`. Put the value (that profile's `API_SERVER_KEY`) in **worker.env** under that name and restart the worker.

   New agents start switched off.

2. **Create token** on the agent's card. The token can only read and comment on the ticket its run is about and report the pull request (`work_items:read`, `comments:write`, `code:report`). Put it in that Hermes profile's config (§2.2).
3. **Check connection**, then switch the agent on.
4. **Repositories → Add repository**: `VTKLeuven/website`, the base branch, setup and test commands, and notes for the agent.
5. In each project: **Project settings → Code**. Tick its repositories, pick the default, optionally pin a code agent, and choose whether items follow their pull requests (In review when one opens, Done when it merges).
6. For the forms that should be fixed automatically: **Intake → Forms → the form → Auto-fix**. Switch it on, pick the repository (or the project's default) and a daily limit.

Members can also start a code run by hand: assign the code agent to an item, @mention it in a comment, or use ⋯ → **Fix with code agent**. Items written outside the team ask for confirmation first, as with the AI teammate.

## 4. Operating it

- Runs show on the item's timeline, with the branch, and on the agent's run page. Pull requests show above the attachments with their state, checks and review.
- **Follow-ups:** a trusted changes-requested review, or failed checks on the current head, start a follow-up run on the same branch, at most **3 per pull request** (D-154). After that the item says so and a person takes over.
- **Stop:** the run card's Stop button, or switch the agent off in Settings → Code agents. Pause (the AI teammate's kill switch) stops code runs too.
- **Revoke:** revoke the agent's token in Settings → Code agents, and suspend the GitHub App's installation if needed.
- **Audit:** agent, token and repository changes and project code settings are in the audit log.

## 5. Development and CI

`pnpm db:seed` adds Seppe (shared) and "Bram's agent" (owned by Bram), both pointing at the worker's fake Hermes; the `VTKLeuven/website` repository linked to WEB; and a published **Website bug** form (`/f/website-bug`) with auto-fix on. With `GITHUB_WEBHOOK_SECRET` set in `.env`, the fake "opens" a pull request by sending a signed `pull_request` webhook to the web, then calls `report_pull_request`. A ticket ending in "?" or containing "question" gets `report_no_fix`; "simulate quota" fails the run with a usage-limit error to exercise the hand-over.

To try a review round in dev, post a signed `pull_request_review` webhook yourself:

```bash
body='{"action":"submitted","repository":{"full_name":"VTKLeuven/website"},"pull_request":{…},"review":{"state":"changes_requested","body":"Use the date helper","author_association":"MEMBER","user":{"login":"bram"}}}'
sig=$(printf '%s' "$body" | openssl dgst -sha256 -hmac "$GITHUB_WEBHOOK_SECRET" | sed 's/^.* //')
curl -X POST localhost:3000/api/webhooks/github -H "x-github-event: pull_request_review" \
  -H "x-hub-signature-256: sha256=$sig" -H 'content-type: application/json' -d "$body"
```
