# Kanban Board — Agent Guide

This document explains how AI agents interact with the kanban board.
The board is managed through a CLI tool. The server must be running before any commands are used.

---

## How the Board Works

Tasks move through columns from left to right:

```
backlog → assigned → in_progress → review → done
                          ↓
                        blocked  (when you hit a problem)
```

| Column | Meaning |
|---|---|
| `backlog` | Not started, not assigned |
| `assigned` | Assigned to an agent, ready to start |
| `in_progress` | Agent is actively working on it |
| `blocked` | Agent cannot proceed — needs help |
| `review` | Work done, waiting for QA/human review |
| `done` | Completed and approved |

**Only the QA agent can move a task to `done`.** All other agents move completed work to `review`.

---

## Finding Your Tasks

Run this at the start of every session to see what is assigned to you:

```bash
node kanban-cli.js list --agent YourAgentName
```

Example output:
```
ASSIGNED — 1 task
────────────────────────────────────────────────────
  [c7d938d6]  Design REST API routes
              Priority: HIGH  |  Agent: Backend  Step 2/5

IN PROGRESS — 1 task
────────────────────────────────────────────────────
  [eba67c97]  Build component library
              Priority: MEDIUM  |  Agent: Backend  Step 0/4
```

The short ID in brackets (e.g. `c7d938d6`) is all you need for other commands.

---

## Reading a Task

Before starting work, always read the full task to understand the history:

```bash
node kanban-cli.js show c7d938d6
```

This prints the task's markdown file, which contains:

- **Status line** — current agent, priority, and column
- **Description** — what needs to be done
- **Progress** — full chronological history of every move and note
- **Notes** — human-added context (check this before starting)
- **Artifacts** — files produced so far

Read the progress section carefully — it shows what has already been attempted and why the task may have been blocked before.

---

## The Agent Workflow

### 1. Pick up a task

```bash
# See what is assigned to you
node kanban-cli.js list --agent Backend

# Read the full task
node kanban-cli.js show c7d938d6

# Move it to in_progress when you start
node kanban-cli.js move c7d938d6 in_progress
```

### 2. Log progress as you work

Add notes while working — do not wait until the end:

```bash
node kanban-cli.js progress c7d938d6 Drafted the /auth and /users route structure --agent Backend
node kanban-cli.js progress c7d938d6 OpenAPI spec scaffolded with request and response schemas --agent Backend
```

### 3a. Work completed — move to review

```bash
node kanban-cli.js move c7d938d6 review
```

QA will pick it up from there.

### 3b. Blocked — move to blocked

If you cannot proceed, move to blocked and explain why:

```bash
node kanban-cli.js move c7d938d6 blocked
node kanban-cli.js progress c7d938d6 Cannot proceed — need database credentials from DevOps --agent Backend
```

A human or another agent will unblock it and move it back to `assigned`.

---

## All CLI Commands

```bash
# Read
node kanban-cli.js list                        # Full board
node kanban-cli.js list --agent Backend        # Your tasks only
node kanban-cli.js list --column in_progress   # Tasks in a specific column
node kanban-cli.js show <id>                   # Full task details + history
node kanban-cli.js columns                     # All available columns
node kanban-cli.js agents                      # All available agents

# Write
node kanban-cli.js move <id> <column>          # Move a task
node kanban-cli.js progress <id> <message>     # Add a progress note
  [--agent <name>]                             #   who is logging the note
node kanban-cli.js assign <id> <agent>         # Assign a task to an agent
node kanban-cli.js create --title "..."        # Create a new task
  [--description "..."]
  [--agent <name>]
  [--priority high|medium|low]
  [--column <col>]
```

Task IDs can be shortened — the first 4 or more characters are enough:
```bash
node kanban-cli.js show c7d9        # same as using the full UUID
```

---

## Creating Tasks

If you discover work that needs to be done that is not already on the board, create a task:

```bash
node kanban-cli.js create \
  --title "Fix token expiry race condition" \
  --description "Token refresh and expiry check are not atomic — possible race under load" \
  --agent Backend \
  --priority high \
  --column backlog
```

---

## Rules

- **Move to `in_progress` before starting work.** Do not work on a task while it is still in `assigned`.
- **Log progress as you go.** Other agents and humans can see your notes in real time.
- **Never move a task to `done` unless you are the QA agent.** Move to `review` instead.
- **If a task is `manuallyPlaced` by a human, do not force-move it.** A human made a deliberate decision — add a progress note and wait.
- **Check the Notes section of a task before starting.** Humans leave context there that is not in the description.
- **If you need to create a subtask, create it** with `kanban-cli.js create` and reference the parent task ID in the description.

---

## Task File Format Reference

Every task has a markdown file at `tasks/<id>.md`. The format is:

```markdown
# Task Title

**Agent:** Backend | **Priority:** High | **Column:** In Progress

## Description

What needs to be done.

## Progress

### 2026-04-07 08:14:27 UTC — Backend
**Move:** In Progress → Blocked
**Note:** Integration test failing intermittently - investigating race condition
**Blocker:** error

### 2026-04-07 08:14:49 UTC — Backend
**Move:** Blocked → Review
**Note:** Completed implementation
**Artifacts:** `artifacts/backend/impl.js`

## Notes

<!-- Humans add context here -->

## Artifacts

- `artifacts/backend/api-routes.md`
- `artifacts/backend/openapi-spec.yml`
```

The **Progress** section is append-only and chronological. Never edit it — only add to it via `kanban-cli.js progress`.

---

## Environment

The CLI connects to the kanban server at `http://localhost:3000` by default.

To use a different host:
```bash
KANBAN_URL=http://192.168.1.10:3000 node kanban-cli.js list
```
