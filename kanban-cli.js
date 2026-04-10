#!/usr/bin/env node
/**
 * kanban-cli.js — AI agent CLI for the kanban board
 *
 * Requires the kanban server to be running (node index.js).
 * Override server URL: KANBAN_URL=http://host:port node kanban-cli.js ...
 *
 * Commands:
 *   list                          All tasks grouped by column
 *   list --agent <name>           Tasks assigned to a specific agent
 *   list --column <col>           Tasks in a specific column
 *   show <id>                     Full details + progress history
 *   move <id> <column>            Move a task to a column
 *   progress <id> <message>       Add a progress note
 *   create --title "..."          Create a new task
 *   assign <id> <agent>           Assign a task to an agent
 *   columns                       List all columns
 *   agents                        List all agents
 *   help                          Show help
 */

const BASE_URL = process.env.KANBAN_URL || 'http://localhost:3000';

// ── Utilities ─────────────────────────────────────────────────────────────────

function colLabel(id) {
  return (id || '').split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function sep(len = 52) { return '─'.repeat(len); }

/** Parse positional args and --flag value pairs from argv slice */
function parseFlags(args) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--')) {
      const key = args[i].slice(2);
      const next = args[i + 1];
      flags[key] = (next && !next.startsWith('--')) ? args[++i] : true;
    } else {
      positional.push(args[i]);
    }
  }
  return { flags, positional };
}

/** HTTP helper — exits on connection refused */
async function api(method, path, body) {
  try {
    const opts = { method, headers: { 'Content-Type': 'application/json' } };
    if (body) opts.body = JSON.stringify(body);
    const res = await fetch(`${BASE_URL}${path}`, opts);
    const data = await res.json();
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    if (err.cause?.code === 'ECONNREFUSED' || err.message?.includes('ECONNREFUSED')) {
      console.error(`\nError: Cannot connect to kanban server at ${BASE_URL}`);
      console.error('Make sure the server is running:  node index.js\n');
      process.exit(1);
    }
    throw err;
  }
}

/** Find a task by full or partial ID (min 4 chars). Returns task object or null. */
async function resolveTask(idOrPartial) {
  if (!idOrPartial || idOrPartial.length < 4) {
    console.error('Task ID must be at least 4 characters.');
    process.exit(1);
  }
  const { data } = await api('GET', '/api/kanban');
  const columns  = data.columns || [];
  const allTasks = columns.flatMap(col => data[col] || []);
  const match    = allTasks.find(t => t.id === idOrPartial || t.id.startsWith(idOrPartial));
  return match || null;
}

// ── Commands ──────────────────────────────────────────────────────────────────

async function cmdList(args) {
  const { flags } = parseFlags(args);
  const agentFilter  = flags.agent;
  const columnFilter = flags.column || flags.col;

  const { data } = await api('GET', '/api/kanban');
  const columns = data.columns || [];

  let totalShown = 0;

  for (const col of columns) {
    if (columnFilter && col !== columnFilter) continue;

    let tasks = data[col] || [];
    if (agentFilter) tasks = tasks.filter(t => t.agent === agentFilter);
    if (tasks.length === 0) continue;

    console.log(`\n${colLabel(col).toUpperCase()} — ${tasks.length} task${tasks.length !== 1 ? 's' : ''}`);
    console.log(sep());

    for (const t of tasks) {
      const priority = (t.priority || 'medium').toUpperCase();
      const agent    = t.agent || 'Unassigned';
      const steps    = t.totalSteps ? `  Step ${t.step || 0}/${t.totalSteps}` : '';
      console.log(`  [${t.id.slice(0, 8)}]  ${t.title}`);
      console.log(`              Priority: ${priority}  |  Agent: ${agent}${steps}`);
      if (t.blockerType) {
        console.log(`              ⚠ Blocked (${t.blockerType})`);
      }
    }
    totalShown += tasks.length;
  }

  if (totalShown === 0) {
    if (agentFilter) {
      console.log(`No tasks assigned to "${agentFilter}".`);
    } else if (columnFilter) {
      console.log(`No tasks in column "${columnFilter}".`);
    } else {
      console.log('Board is empty.');
    }
    return;
  }

  console.log(`\nTotal: ${totalShown} task${totalShown !== 1 ? 's' : ''}`);
  if (agentFilter) console.log(`Filtered to agent: ${agentFilter}`);
}

async function cmdShow(args) {
  const id = args[0];
  if (!id) {
    console.error('Usage: kanban-cli.js show <task-id>');
    process.exit(1);
  }

  const task = await resolveTask(id);
  if (!task) {
    console.error(`No task found matching "${id}"`);
    process.exit(1);
  }

  const { data, ok } = await api('GET', `/api/task/${task.id}`);
  if (!ok) { console.error(`Error: ${data.error}`); process.exit(1); }

  // The markdown file is the richest source — print it directly
  if (data.markdownContent) {
    console.log('\n' + data.markdownContent);
  } else {
    // Fallback plain text
    console.log(`\nID:          ${data.id}`);
    console.log(`Title:       ${data.title}`);
    console.log(`Column:      ${colLabel(data.column)}`);
    console.log(`Agent:       ${data.agent || 'Unassigned'}`);
    console.log(`Priority:    ${(data.priority || 'medium').toUpperCase()}`);
    console.log(`Description: ${data.description || '(none)'}`);
  }
}

async function cmdMove(args) {
  const [id, column] = args;
  if (!id || !column) {
    console.error('Usage: kanban-cli.js move <task-id> <column>');
    console.error('       e.g.  kanban-cli.js move abc123 review');
    process.exit(1);
  }

  const task = await resolveTask(id);
  if (!task) { console.error(`No task found matching "${id}"`); process.exit(1); }

  const { data, ok } = await api('POST', '/api/move', { taskId: task.id, state: column });
  if (!ok) { console.error(`Error: ${data.error}`); process.exit(1); }

  console.log(`\n✓ Moved "${task.title}"`);
  console.log(`  ${colLabel(data.sourceState)}  →  ${colLabel(data.targetState)}\n`);
}

async function cmdProgress(args) {
  // progress <id> <message words...> [--agent <name>]
  const { flags, positional } = parseFlags(args);
  const id      = positional[0];
  const message = positional.slice(1).join(' ');

  if (!id || !message) {
    console.error('Usage: kanban-cli.js progress <task-id> <message> [--agent <name>]');
    console.error('       e.g.  kanban-cli.js progress abc123 Completed auth endpoints --agent Backend');
    process.exit(1);
  }

  const task = await resolveTask(id);
  if (!task) { console.error(`No task found matching "${id}"`); process.exit(1); }

  const { data, ok } = await api('POST', `/api/task/${task.id}/progress`, {
    agent:       flags.agent || null,
    reason:      message,
    artifacts:   [],
    blockerType: null
  });
  if (!ok) { console.error(`Error: ${data.error}`); process.exit(1); }

  console.log(`\n✓ Progress note added to "${task.title}"`);
  console.log(`  "${message}"\n`);
}

async function cmdCreate(args) {
  const { flags } = parseFlags(args);

  if (!flags.title) {
    console.error('Usage: kanban-cli.js create --title "Task title"');
    console.error('         [--description "..."] [--agent <name>]');
    console.error('         [--priority high|medium|low] [--column <col>]');
    process.exit(1);
  }

  const { data, ok } = await api('POST', '/api/tasks', {
    title:       flags.title,
    description: flags.description || '',
    agent:       flags.agent       || null,
    priority:    flags.priority    || 'medium',
    column:      flags.column      || 'backlog'
  });
  if (!ok) { console.error(`Error: ${data.error}`); process.exit(1); }

  const t = data.task;
  console.log(`\n✓ Created "${t.title}"`);
  console.log(`  ID:       ${t.id}`);
  console.log(`  Short ID: ${t.id.slice(0, 8)}  (use this in other commands)`);
  console.log(`  Column:   ${colLabel(t.column)}`);
  console.log(`  Agent:    ${t.agent || 'Unassigned'}`);
  console.log(`  Priority: ${(t.priority || 'medium').toUpperCase()}\n`);
}

async function cmdAssign(args) {
  const [id, agent] = args;
  if (!id || !agent) {
    console.error('Usage: kanban-cli.js assign <task-id> <agent>');
    process.exit(1);
  }

  const task = await resolveTask(id);
  if (!task) { console.error(`No task found matching "${id}"`); process.exit(1); }

  const { data, ok } = await api('PATCH', `/api/task/${task.id}`, { agent });
  if (!ok) { console.error(`Error: ${data.error}`); process.exit(1); }

  console.log(`\n✓ Assigned "${task.title}" → ${agent}\n`);
}

async function cmdColumns() {
  const { data } = await api('GET', '/api/kanban');
  const columns  = data.columns || [];

  console.log('\nColumns (in order):\n');
  columns.forEach((col, i) => {
    console.log(`  ${String(i + 1).padStart(2)}. ${col.padEnd(18)} ${colLabel(col)}`);
  });
  console.log();
}

async function cmdAgents() {
  const { data } = await api('GET', '/api/agents');
  const agents   = data.agents || [];

  console.log('\nAgents:\n');
  agents.forEach(a => console.log(`  •  ${a}`));
  console.log();
}

function cmdHelp() {
  console.log(`
kanban-cli — AI agent interface for the kanban board
Server: ${BASE_URL}

USAGE
  node kanban-cli.js <command> [args] [options]

READ
  list                          All tasks grouped by column
  list --agent <name>           Tasks assigned to a specific agent
  list --column <col>           Tasks in a specific column (e.g. in_progress)
  show <id>                     Full details + complete progress history
  columns                       List all columns with their IDs
  agents                        List all agents

WRITE
  move <id> <column>            Move a task to a column
  progress <id> <message>       Add a progress note (no column change)
    [--agent <name>]              Who is logging the note
  assign <id> <agent>           Assign a task to an agent
  create --title "..."          Create a new task
    [--description "..."]
    [--agent <name>]
    [--priority high|medium|low]
    [--column <col>]

NOTES
  • Task IDs can be shortened — first 4+ characters are enough
      e.g.  node kanban-cli.js show 9fa952bc
  • Column IDs use underscores: backlog, in_progress, review, done, etc.
  • Server must be running:  node index.js
  • Override URL:  KANBAN_URL=http://host:3000 node kanban-cli.js ...
`);
}

// ── Dispatch ──────────────────────────────────────────────────────────────────

const [,, cmd, ...rest] = process.argv;

const commands = {
  list:     cmdList,
  show:     cmdShow,
  move:     cmdMove,
  progress: cmdProgress,
  create:   cmdCreate,
  assign:   cmdAssign,
  columns:  cmdColumns,
  agents:   cmdAgents,
  help:     () => cmdHelp(),
};

if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
  cmdHelp();
} else if (commands[cmd]) {
  commands[cmd](rest).catch(err => {
    console.error(`\nUnexpected error: ${err.message}\n`);
    process.exit(1);
  });
} else {
  console.error(`\nUnknown command: "${cmd}"`);
  console.error('Run  node kanban-cli.js help  to see available commands.\n');
  process.exit(1);
}
