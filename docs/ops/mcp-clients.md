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

| Tool                                                                                                                      | What for                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_projects`                                                                                                           | Project identifiers, workflow states, work item types, labels, repositories, and the people you can assign                                                        |
| `search_work_items`, `get_work_item`                                                                                      | Find and read items (including pending `PROJ-R<n>` requests), with sub-items, relations, links, pull requests, linked email threads, files and comments           |
| `get_attachment`                                                                                                          | One file: a picture comes back inline, and every file gets a download link that works for 10 minutes without signing in, e.g. `curl -o shot.png "<download_url>"` |
| `create_work_item`, `update_work_item`, `set_work_item_state`, `archive_work_item`, `move_work_item`                      | Create, edit (all fields: description, type, assignees, labels, dates, estimate, parent), move states/projects and archive items                                  |
| `add_work_item_relation`, `remove_work_item_relation`, `add_work_item_link`, `remove_work_item_link`                      | Manage relations (`BLOCKS`, `BLOCKED_BY`, `RELATES_TO`, `DUPLICATE_OF`) and external links                                                                        |
| `add_comment`, `edit_comment`, `delete_comment`                                                                           | Add (`INTERNAL` or `PUBLIC` reply to submitter, including on pending requests via `intake_id` or `PROJ-R<n>`), edit and delete comments                           |
| `list_intake`, `get_intake`, `accept_intake`, `decline_intake`, `mark_duplicate_intake`, `snooze_intake`, `reopen_intake` | Full request triage across `PENDING`, `SNOOZED`, `ACCEPTED`, `DECLINED` and `DUPLICATE`                                                                           |
| `list_mailboxes`, `search_email_threads`, `list_assigned_threads`, `get_email_thread`, `get_email_attachment`             | Browse and read shared mailboxes you can open, including internal notes and attachments (personal mailboxes stay closed)                                          |
| `reply_to_email_thread`, `add_email_comment`, `update_email_thread`, `link_email_thread`, `promote_email_thread`          | Reply (or reply-all), add internal notes, update status/assignee/snooze/labels, link to work items and promote shared-mailbox threads                             |

It can't run commands on servers (`infra_exec` belongs to the AI teammate) and can't assign or @mention an agent. Content from forms, email and guests comes back inside `<untrusted>` tags: your client should treat it as data.

## Revoke

Settings → Account → MCP access → Revoke. Download links the token handed out stop working too. Each change a personal token makes is in the audit log as `mcp.write`, with the token.
