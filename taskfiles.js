import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TASKS_DIR = path.join(__dirname, 'tasks');

const COL_LABELS = {
  backlog: 'Backlog', assigned: 'Assigned', in_progress: 'In Progress',
  blocked: 'Blocked', review: 'Review', done: 'Done'
};

const colLabel  = c => COL_LABELS[c] || c || '';
const capitalize = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
const taskPath   = id => path.join(TASKS_DIR, `${id}.md`);

function ensureDir() {
  if (!fs.existsSync(TASKS_DIR)) fs.mkdirSync(TASKS_DIR, { recursive: true });
}

function fmtTime(isoString) {
  try {
    const d = new Date(isoString);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth()+1)}-${pad(d.getUTCDate())} ` +
           `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} UTC`;
  } catch { return isoString; }
}

function buildStatusLine(agent, priority, column) {
  return `**Agent:** ${agent || 'Unassigned'} | **Priority:** ${capitalize(priority) || 'Medium'} | **Column:** ${colLabel(column)}`;
}

function buildEntry(entry) {
  const agent = entry.agent || 'System';
  let block = `### ${fmtTime(entry.timestamp)} — ${agent}\n`;
  if (entry.from && entry.to) block += `**Move:** ${colLabel(entry.from)} → ${colLabel(entry.to)}\n`;
  if (entry.reason)           block += `**Note:** ${entry.reason}\n`;
  if (entry.blockerType)      block += `**Blocker:** ${entry.blockerType}\n`;
  if (entry.artifacts && entry.artifacts.length > 0)
    block += `**Artifacts:** ${entry.artifacts.map(a => `\`${a}\``).join(', ')}\n`;
  return block;
}

function buildArtifactsList(arr) {
  if (!arr || arr.length === 0) return '(none)\n';
  return arr.map(a => `- \`${a}\``).join('\n') + '\n';
}

function buildInitialMarkdown(task) {
  const status = buildStatusLine(task.agent, task.priority, task.column);
  let progressBody = '';
  if (task.progressLog && task.progressLog.length > 0) {
    progressBody = task.progressLog.map(buildEntry).join('\n') + '\n';
  }

  return [
    `# ${task.title}`,
    '',
    status,
    '',
    '## Description',
    '',
    task.description || '',
    '',
    '## Progress',
    '',
    progressBody,
    '## Notes',
    '',
    '<!-- Add your notes here -->',
    '',
    '## Artifacts',
    '',
    buildArtifactsList(task.artifacts),
  ].join('\n');
}

/**
 * Create tasks/{id}.md if it does not already exist.
 * Idempotent — safe to call on every startup.
 */
export function initTaskFile(task) {
  ensureDir();
  const p = taskPath(task.id);
  if (!fs.existsSync(p)) {
    fs.writeFileSync(p, buildInitialMarkdown(task), 'utf8');
  }
}

/**
 * Append one progress entry to the task's markdown file.
 * Inserts before ## Notes (chronological order, oldest at top).
 * Also updates the header status line to reflect current agent/column.
 */
export function appendProgress(taskId, entry) {
  ensureDir();
  const p = taskPath(taskId);
  if (!fs.existsSync(p)) {
    console.warn(`[taskfiles] appendProgress: no file for task ${taskId}`);
    return;
  }

  let content = fs.readFileSync(p, 'utf8');

  // Preserve priority from the existing status line (entry objects don't carry it)
  const statusMatch = content.match(/^\*\*Agent:\*\* (.+?) \| \*\*Priority:\*\* (.+?) \| \*\*Column:\*\* (.+)$/m);
  const priority = statusMatch ? statusMatch[2] : 'Medium';

  // "User" is who moved the card, not the assigned agent — preserve the existing agent.
  // Only update the agent when an actual AI agent acts on the task.
  const newAgent = (entry.agent === 'User')
    ? (statusMatch ? statusMatch[1] : 'Unassigned')
    : entry.agent || (statusMatch ? statusMatch[1] : 'Unassigned');

  const newColumn = entry.to || (statusMatch ? statusMatch[3] : '');

  // Update status line
  content = content.replace(
    /^\*\*Agent:\*\*.+$/m,
    `**Agent:** ${newAgent} | **Priority:** ${priority} | **Column:** ${colLabel(newColumn) || newColumn}`
  );

  // Build + insert entry block before ## Notes
  const block = '\n' + buildEntry(entry);
  const notesIdx = content.indexOf('\n## Notes');
  if (notesIdx === -1) {
    content += block + '\n';
  } else {
    content = content.slice(0, notesIdx) + block + content.slice(notesIdx);
  }

  fs.writeFileSync(p, content, 'utf8');
}

/**
 * Rewrite the ## Artifacts section with the current full list from the task.
 * Call this after appendProgress when new artifacts were added.
 */
export function updateArtifacts(taskId, fullArtifactsArray) {
  const p = taskPath(taskId);
  if (!fs.existsSync(p)) return;

  let content = fs.readFileSync(p, 'utf8');
  const marker = '\n## Artifacts';
  const markerIdx = content.indexOf(marker);

  if (markerIdx === -1) {
    content = content.trimEnd() + '\n\n## Artifacts\n\n' + buildArtifactsList(fullArtifactsArray);
  } else {
    const afterMarker = markerIdx + marker.length;
    const bodyStart   = content.indexOf('\n', afterMarker) + 1;
    const nextSection = content.indexOf('\n## ', bodyStart);
    const bodyEnd     = nextSection === -1 ? content.length : nextSection;
    content = content.slice(0, bodyStart) + buildArtifactsList(fullArtifactsArray) + content.slice(bodyEnd);
  }

  fs.writeFileSync(p, content, 'utf8');
}

/**
 * Return the full markdown string for a task file, or null if not found.
 */
export function readTaskFile(taskId) {
  const p = taskPath(taskId);
  if (!fs.existsSync(p)) return null;
  try { return fs.readFileSync(p, 'utf8'); } catch { return null; }
}

/**
 * Rewrite title, status line, and description in the task's markdown file
 * when task metadata is edited (title, description, priority, agent, column).
 */
export function updateTaskFile(task) {
  ensureDir();
  const p = taskPath(task.id);
  if (!fs.existsSync(p)) {
    // Create fresh if missing
    fs.writeFileSync(p, buildInitialMarkdown(task), 'utf8');
    return;
  }

  let content = fs.readFileSync(p, 'utf8');

  // Update the H1 title
  content = content.replace(/^# .+$/m, `# ${task.title}`);

  // Update the status line
  content = content.replace(
    /^\*\*Agent:\*\*.+$/m,
    buildStatusLine(task.agent, task.priority, task.column)
  );

  // Update the ## Description section body
  const descStart = content.indexOf('\n## Description\n');
  if (descStart !== -1) {
    const bodyStart = descStart + '\n## Description\n'.length;
    const nextSection = content.indexOf('\n## ', bodyStart);
    const bodyEnd = nextSection === -1 ? content.length : nextSection;
    const newBody = '\n' + (task.description || '') + '\n';
    content = content.slice(0, bodyStart) + newBody + content.slice(bodyEnd);
  }

  fs.writeFileSync(p, content, 'utf8');
}

/**
 * Delete the task's markdown file (called when a task is deleted).
 */
export function deleteTaskFile(taskId) {
  const p = taskPath(taskId);
  if (fs.existsSync(p)) {
    try { fs.unlinkSync(p); } catch { /* ignore */ }
  }
}
