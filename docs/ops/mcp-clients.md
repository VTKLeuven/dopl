# Using Dopl from Claude Code or another MCP client

Dopl's MCP server is at `https://dopl.vtk.be/api/mcp`. The AI teammate (Hermes) uses it with its own token (`docs/ops/agent-setup.md`). People use it with a **personal token**, which acts as them (D-157).

## Connect

1. In Dopl, open **Settings → Account → MCP access → New token**. Pick the scopes (all by default), optionally limit it to some projects, and choose when it expires.
2. Copy the token: it's shown once. The dialog also shows the command for Claude Code:

   ```bash
   claude mcp add --transport http dopl https://dopl.vtk.be/api/mcp --header "Authorization: Bearer dopl_pat_…"
   ```

   Other clients need the same URL and `Authorization: Bearer` header (Streamable HTTP).

3. If you used an AI teammate token (`dopl_mcp_…`) in your client before, replace it with your personal one, so what you do shows your name.

## What it can do

| Tool                                                           | What for                                                                                                                                                          |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_projects`                                                | Project identifiers, workflow states, labels, and the people you can assign                                                                                       |
| `search_work_items`, `get_work_item`                           | Find and read items, with their files and recent comments                                                                                                         |
| `get_attachment`                                               | One file: a picture comes back inline, and every file gets a download link that works for 10 minutes without signing in, e.g. `curl -o shot.png "<download_url>"` |
| `create_work_item`                                             | New item with state, priority, assignees (`"me"` works), labels, due date and parent                                                                              |
| `update_work_item`, `set_work_item_state`, `add_comment`       | Edit, move and comment                                                                                                                                            |
| `list_intake`, `get_intake`, `accept_intake`, `decline_intake` | Triage requests; accepting can set state, priority, assignees and labels                                                                                          |
| `list_assigned_threads`, `get_email_thread`                    | Shared-mailbox threads assigned to you                                                                                                                            |

It can't run commands on servers (`infra_exec` belongs to the AI teammate) and can't assign or @mention an agent. Content from forms, email and guests comes back inside `<untrusted>` tags: your client should treat it as data.

## Revoke

Settings → Account → MCP access → Revoke. Download links the token handed out stop working too. Each change a personal token makes is in the audit log as `mcp.write`, with the token.
