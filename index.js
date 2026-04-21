import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

import Orchestrator from './orchestrator.js';
import Agent from './agent.js';
import { renderBoard } from './display.js';
import { readKanban, writeKanban } from './filelock.js';
import { v4 as uuidv4 } from 'uuid';
import { initTaskFile, appendProgress, readTaskFile, updateTaskFile, deleteTaskFile } from './taskfiles.js';
import { messages as chatMessages, getMessages as getChatMessages } from './chat-store.js';

// Get __dirname for ES modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// No API key needed - agents use OpenClaw's built-in LLM

console.log('=' .repeat(60));
console.log('AI AGENT KANBAN SYSTEM');
console.log('=' .repeat(60));
console.log();
console.log('Starting system...');
console.log();

// Create orchestrator instance
const orchestrator = new Orchestrator();
orchestrator.start();

// Create agents
const backendAgent = new Agent('Backend', 'Backend Engineer', orchestrator);
const frontendAgent = new Agent('Frontend', 'Frontend Engineer', orchestrator);
const qaAgent = new Agent('QA', 'QA Engineer', orchestrator);

// Start all agents
console.log('[System] Starting agents...');
backendAgent.start();
frontendAgent.start();
qaAgent.start();

// Initial board render
renderBoard(readKanban());

// Display refresh loop
const displayIntervalMs = parseInt(process.env.DISPLAY_INTERVAL_MS) || 2000;
setInterval(() => {
  const data = readKanban();
  if (data) {
    renderBoard(data);
  }
}, displayIntervalMs);

// Graceful shutdown handler
process.on('SIGINT', () => {
  console.log('\n\nShutting down...');
  
  // Stop all agents
  backendAgent.stop();
  frontendAgent.stop();
  qaAgent.stop();
  
  // Stop orchestrator
  orchestrator.stop();
  
  console.log('System stopped.');
  process.exit(0);
});

// Handle uncaught errors
process.on('uncaughtException', (err) => {
  console.error('\nUncaught Exception:', err);
  console.log('Shutting down...');
  process.exit(1);
});

// Start web server
const app = express();
const PORT = parseInt(process.env.PORT) || 3000;

// Middleware
app.use(express.json());
app.use('/static', express.static(path.join(__dirname, 'public')));

// Serve index.html at root
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Serve chat interface at /chat
app.get('/chat', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'chat', 'index.html'));
});

// ── Project helpers ─────────────────────────────────────────────────────────

function ensureProjects(kanban) {
  if (!kanban.projects || kanban.projects.length === 0) {
    kanban.projects = [{
      id: 'default',
      name: 'My Board',
      color: '#667eea',
      columns: kanban.columns || ['backlog', 'in_progress', 'review', 'done']
    }];
  }
  // Migrate any tasks that don't have a projectId
  if (kanban.tasks) {
    kanban.tasks.forEach(t => { if (!t.projectId) t.projectId = 'default'; });
  }
  return kanban;
}

function getProjectColumns(kanban, projectId) {
  const proj = (kanban.projects || []).find(p => p.id === projectId);
  return proj ? proj.columns : (kanban.columns || ['backlog', 'in_progress', 'review', 'done']);
}

// ── Project CRUD ─────────────────────────────────────────────────────────────

app.get('/api/projects', (req, res) => {
  try {
    const kanban = ensureProjects(readKanban());
    res.json({ projects: kanban.projects });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects', async (req, res) => {
  try {
    const { name, color } = req.body;
    if (!name || !name.trim()) return res.status(400).json({ error: 'Project name is required' });
    const kanban = ensureProjects(readKanban());
    const project = {
      id: uuidv4(),
      name: name.trim(),
      color: color || '#667eea',
      columns: ['backlog', 'in_progress', 'review', 'done']
    };
    kanban.projects.push(project);
    await writeKanban(kanban);
    res.json({ project });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/projects/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const kanban = ensureProjects(readKanban());
    const idx = kanban.projects.findIndex(p => p.id === id);
    if (idx === -1) return res.status(404).json({ error: 'Project not found' });
    if (kanban.projects.length === 1) return res.status(400).json({ error: 'Cannot delete the last project' });
    kanban.projects.splice(idx, 1);
    kanban.tasks = (kanban.tasks || []).filter(t => t.projectId !== id);
    await writeKanban(kanban);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// API: Get current kanban state
app.get('/api/kanban', async (req, res) => {
  try {
    const data = ensureProjects(readKanban());
    if (!data) return res.status(500).json({ error: 'Failed to read kanban data' });

    const projectId = req.query.projectId || data.projects[0]?.id || 'default';
    const columns = getProjectColumns(data, projectId);

    // Transform flat task list into state-keyed structure for web UI
    const transformed = {};
    columns.forEach(state => { transformed[state] = []; });

    // Distribute tasks for this project into their respective columns
    (data.tasks || []).forEach(task => {
      if (task.projectId && task.projectId !== projectId) return;
      const state = task.column || columns[0] || 'backlog';
      if (!transformed[state]) transformed[state] = [];
      transformed[state].push(task);
    });

    transformed.columns = columns;
    transformed.projects = data.projects;
    transformed.currentProjectId = projectId;
    transformed.agents = data.agents || ['Backend', 'Frontend', 'QA', 'DevOps'];

    if (data.eventLog) {
      const projectEvents = data.eventLog.filter(e => !e.projectId || e.projectId === projectId);
      transformed.events = { recent: projectEvents };
      transformed.eventLog = projectEvents;
    }

    res.json(transformed);
  } catch (err) {
    console.error('[API Error]', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Move task to different state
app.post('/api/move', async (req, res) => {
  try {
    const { taskId, state } = req.body;
    if (!taskId || !state) {
      return res.status(400).json({ error: 'Missing taskId or state' });
    }

    const kanban = ensureProjects(readKanban());
    const taskForProject = kanban.tasks.find(t => t.id === taskId);
    const projectId = taskForProject?.projectId || 'default';
    const validStates = getProjectColumns(kanban, projectId);
    if (!validStates.includes(state)) {
      return res.status(400).json({ error: 'Invalid state. Must be one of: ' + validStates.join(', ') });
    }
    let sourceState = null;

    // Find the task in flat tasks array (kanban.json stores data as {tasks: [...], columns: [...]})
    const taskIndex = kanban.tasks.findIndex(t => t.id === taskId);

    if (taskIndex === -1) {
      return res.status(404).json({ error: 'Task not found' });
    }

    // Get old column and update to new state
    sourceState = kanban.tasks[taskIndex].column;
    kanban.tasks[taskIndex].column = state;
    
    // Mark as manually placed â€” agents will NOT auto-move these tasks
    kanban.tasks[taskIndex].manuallyPlaced = true;
    
    // Update timestamp
    kanban.tasks[taskIndex].updatedAt = new Date().toISOString();

    // Add event log
    const now = new Date().toISOString();
    if (!kanban.eventLog) kanban.eventLog = [];
    kanban.eventLog.push({
      type: 'MOVE_CARD',
      taskId,
      projectId,
      agentName: 'User',
      from: sourceState,
      to: state,
      reason: `Manually moved from ${sourceState} to ${state}`,
      timestamp: now
    });

    // Keep only last 50 events
    if (kanban.eventLog.length > 50) {
      kanban.eventLog = kanban.eventLog.slice(-50);
    }

    // Append to the task's markdown file (user move)
    appendProgress(kanban.tasks[taskIndex].id, {
      timestamp: now,
      agent: 'User',
      from: sourceState,
      to: state,
      reason: `Manually moved from ${sourceState} to ${state}`,
      artifacts: [],
      blockerType: null
    });

    await writeKanban(kanban);
    
    console.log(`[API] Moved task "${kanban.tasks[taskIndex].title}" from ${sourceState} to ${state}`);
    res.json({ success: true, sourceState, targetState: state });
  } catch (err) {
    console.error('[API Error]', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Lightweight status check â€” frontend polls this to detect changes without fetching full board
app.get('/api/status', (req, res) => {
  try {
    const data = readKanban();
    if (!data) return res.status(500).json({ error: 'Failed to read kanban data' });
    // Use the latest updatedAt across all tasks + event count as a cheap change fingerprint
    let lastUpdated = 0;
    for (const task of data.tasks || []) {
      const t = task.updatedAt ? new Date(task.updatedAt).getTime() : 0;
      if (t > lastUpdated) lastUpdated = t;
    }
    res.json({ lastUpdated, eventCount: (data.eventLog || []).length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// API: Get a single task with full progress log (for AI agents)
app.get('/api/task/:id', (req, res) => {
  try {
    const data = readKanban();
    if (!data) return res.status(500).json({ error: 'Failed to read kanban data' });
    const task = data.tasks.find(t => t.id === req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    const markdownContent = readTaskFile(req.params.id);
    res.json({ ...task, markdownContent });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// API: Get all in-progress cards with full progress log (for AI dev agents)
app.get('/api/in-progress', (req, res) => {
  try {
    const data = readKanban();
    if (!data) return res.status(500).json({ error: 'Failed to read kanban data' });
    const tasks = data.tasks.filter(t => t.column === 'in_progress');
    res.json(tasks);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// API: Get all review cards with full progress log (for QA agent to see what dev did)
app.get('/api/review', (req, res) => {
  try {
    const data = readKanban();
    if (!data) return res.status(500).json({ error: 'Failed to read kanban data' });
    const tasks = data.tasks.filter(t => t.column === 'review');
    res.json(tasks);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// API: Add a progress note to a task (for AI agents to document work without moving the card)
app.post('/api/task/:id/progress', async (req, res) => {
  try {
    const { agent, reason, artifacts, blockerType } = req.body;
    if (!reason) return res.status(400).json({ error: 'Missing reason' });

    const kanban = readKanban();
    if (!kanban) return res.status(500).json({ error: 'Failed to read kanban data' });

    const task = kanban.tasks.find(t => t.id === req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });

    const entry = {
      timestamp: new Date().toISOString(),
      agent: agent || 'System',
      from: task.column,
      to: task.column,
      reason,
      artifacts: artifacts || [],
      blockerType: blockerType || null
    };
    task.updatedAt = entry.timestamp;

    appendProgress(task.id, entry);

    await writeKanban(kanban);
    const markdownContent = readTaskFile(task.id);
    res.json({ success: true, markdownContent });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// API: Get agents list
app.get('/api/agents', (req, res) => {
  try {
    const data = readKanban();
    res.json({ agents: data.agents || ['Backend', 'Frontend', 'QA', 'DevOps'] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// API: Add an agent
app.post('/api/agents', async (req, res) => {
  try {
    const { name } = req.body;
    if (!name || !name.trim()) return res.status(400).json({ error: 'Missing name' });
    const agentName = name.trim();
    const kanban = readKanban();
    if (!kanban.agents) kanban.agents = ['Backend', 'Frontend', 'QA', 'DevOps'];
    if (kanban.agents.includes(agentName)) return res.status(409).json({ error: `Agent "${agentName}" already exists` });
    kanban.agents.push(agentName);
    await writeKanban(kanban);
    console.log(`[API] Added agent "${agentName}"`);
    res.json({ success: true, agents: kanban.agents });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// API: Delete an agent
app.delete('/api/agents/:name', async (req, res) => {
  try {
    const { name } = req.params;
    const kanban = readKanban();
    if (!kanban.agents) kanban.agents = ['Backend', 'Frontend', 'QA', 'DevOps'];
    if (!kanban.agents.includes(name)) return res.status(404).json({ error: 'Agent not found' });
    kanban.agents = kanban.agents.filter(a => a !== name);
    await writeKanban(kanban);
    console.log(`[API] Deleted agent "${name}"`);
    res.json({ success: true, agents: kanban.agents });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// API: Add a new column
app.post('/api/columns', async (req, res) => {
  try {
    const { label, projectId } = req.body;
    if (!label || !label.trim()) return res.status(400).json({ error: 'Missing label' });
    const id = label.trim().toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '');
    if (!id) return res.status(400).json({ error: 'Invalid label — use letters, numbers, or spaces' });

    const kanban = ensureProjects(readKanban());
    const projId = projectId || kanban.projects[0]?.id || 'default';
    const proj = kanban.projects.find(p => p.id === projId);
    if (!proj) return res.status(404).json({ error: 'Project not found' });

    if (proj.columns.includes(id)) return res.status(409).json({ error: `Column “${id}” already exists` });

    // Insert before “done” if it exists, otherwise append
    const doneIdx = proj.columns.indexOf('done');
    if (doneIdx !== -1) proj.columns.splice(doneIdx, 0, id);
    else proj.columns.push(id);

    await writeKanban(kanban);
    res.json({ success: true, id, columns: proj.columns });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// API: Delete a column (tasks are moved to first remaining column)
app.delete('/api/columns/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const projectId = req.query.projectId;
    const kanban = ensureProjects(readKanban());
    const projId = projectId || kanban.projects[0]?.id || 'default';
    const proj = kanban.projects.find(p => p.id === projId);
    if (!proj) return res.status(404).json({ error: 'Project not found' });

    if (!proj.columns.includes(id)) return res.status(404).json({ error: 'Column not found' });
    if (proj.columns.length <= 1) return res.status(400).json({ error: 'Cannot delete the last column' });

    const fallback = proj.columns.find(c => c !== id) || 'backlog';
    let moved = 0;
    for (const task of kanban.tasks) {
      if (task.projectId === projId && task.column === id) {
        task.column = fallback; task.updatedAt = new Date().toISOString(); moved++;
      }
    }

    proj.columns = proj.columns.filter(c => c !== id);
    await writeKanban(kanban);
    res.json({ success: true, columns: proj.columns, tasksMoved: moved, movedTo: fallback });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// API: Create a new task
app.post('/api/tasks', async (req, res) => {
  try {
    const { title, description, priority, agent, column, projectId } = req.body;
    if (!title || !title.trim()) return res.status(400).json({ error: 'Missing title' });

    const kanban = ensureProjects(readKanban());
    const projId = projectId || kanban.projects[0]?.id || 'default';
    const columns = getProjectColumns(kanban, projId);
    const targetColumn = column && columns.includes(column) ? column : (columns[0] || 'backlog');

    const task = {
      id: uuidv4(),
      projectId: projId,
      title: title.trim(),
      description: description || '',
      column: targetColumn,
      agent: agent || null,
      priority: priority || 'medium',
      dependencies: [],
      step: 0,
      totalSteps: 0,
      blockerType: null,
      artifacts: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      manuallyPlaced: true
    };

    kanban.tasks.push(task);
    if (!kanban.eventLog) kanban.eventLog = [];
    kanban.eventLog.push({
      type: 'MOVE_CARD',
      taskId: task.id,
      projectId: projId,
      agentName: 'User',
      from: null,
      to: targetColumn,
      reason: `Task created: ${task.title}`,
      timestamp: task.createdAt
    });
    if (kanban.eventLog.length > 50) kanban.eventLog = kanban.eventLog.slice(-50);

    initTaskFile(task);
    await writeKanban(kanban);
    console.log(`[API] Created task "${task.title}" in ${targetColumn}`);
    res.json({ success: true, task });
  } catch (err) {
    console.error('[API Error]', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Update task metadata (title, description, priority, agent, column)
app.patch('/api/task/:id', async (req, res) => {
  try {
    const kanban = readKanban();
    const taskIndex = kanban.tasks.findIndex(t => t.id === req.params.id);
    if (taskIndex === -1) return res.status(404).json({ error: 'Task not found' });

    const task = kanban.tasks[taskIndex];
    const { title, description, priority, agent, column } = req.body;
    const projColumns = getProjectColumns(kanban, task.projectId || 'default');

    if (title !== undefined) task.title = title.trim();
    if (description !== undefined) task.description = description;
    if (priority !== undefined) task.priority = priority;
    if (agent !== undefined) task.agent = agent || null;
    if (column !== undefined && projColumns.includes(column)) {
      const fromCol = task.column;
      task.column = column;
      task.manuallyPlaced = true;
      if (fromCol !== column) {
        if (!kanban.eventLog) kanban.eventLog = [];
        const now = new Date().toISOString();
        kanban.eventLog.push({
          type: 'MOVE_CARD',
          taskId: task.id,
          projectId: task.projectId || 'default',
          agentName: 'User',
          from: fromCol,
          to: column,
          reason: `Moved to ${column} via edit`,
          timestamp: now
        });
        if (kanban.eventLog.length > 50) kanban.eventLog = kanban.eventLog.slice(-50);
      }
    }
    task.updatedAt = new Date().toISOString();

    updateTaskFile(task);
    await writeKanban(kanban);
    console.log(`[API] Updated task "${task.title}"`);
    const markdownContent = readTaskFile(task.id);
    res.json({ success: true, task: { ...task, markdownContent } });
  } catch (err) {
    console.error('[API Error]', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Delete a task
app.delete('/api/task/:id', async (req, res) => {
  try {
    const kanban = readKanban();
    const taskIndex = kanban.tasks.findIndex(t => t.id === req.params.id);
    if (taskIndex === -1) return res.status(404).json({ error: 'Task not found' });

    const [task] = kanban.tasks.splice(taskIndex, 1);
    deleteTaskFile(task.id);

    if (!kanban.eventLog) kanban.eventLog = [];
    kanban.eventLog.push({
      type: 'DELETE_CARD',
      taskId: task.id,
      projectId: task.projectId || 'default',
      agentName: 'User',
      reason: `Task deleted: ${task.title}`,
      timestamp: new Date().toISOString()
    });
    if (kanban.eventLog.length > 50) kanban.eventLog = kanban.eventLog.slice(-50);

    await writeKanban(kanban);
    console.log(`[API] Deleted task "${task.title}"`);
    res.json({ success: true });
  } catch (err) {
    console.error('[API Error]', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Reorder columns
app.put('/api/columns/order', async (req, res) => {
  try {
    const { columns, projectId } = req.body;
    if (!Array.isArray(columns)) return res.status(400).json({ error: 'columns must be an array' });

    const kanban = ensureProjects(readKanban());
    const projId = projectId || kanban.projects[0]?.id || 'default';
    const proj = kanban.projects.find(p => p.id === projId);
    if (!proj) return res.status(404).json({ error: 'Project not found' });

    if (columns.length !== proj.columns.length || !columns.every(c => proj.columns.includes(c))) {
      return res.status(400).json({ error: 'Column set does not match existing columns' });
    }

    proj.columns = columns;
    await writeKanban(kanban);
    res.json({ success: true, columns: proj.columns });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
// ============================================
// CHAT API ENDPOINTS
// ============================================

import { appendMessage as appendChatMessage } from './chat-store.js';

// GET /api/chat - Get last N chat messages (optionally filtered by projectId)
app.get('/api/chat', (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 100;
    const projectId = req.query.projectId || null;
    const messages = getChatMessages(limit, projectId);
    res.json({ success: true, messages });
  } catch (err) {
    console.error('[API Error]', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/chat - Add a new chat message (WebSocket-style)
app.post('/api/chat', (req, res) => {
  try {
    const { agent, message, projectId } = req.body;
    if (!agent || !message) {
      return res.status(400).json({ error: 'Missing agent or message' });
    }

    const newMessage = appendChatMessage({
      agent,
      message,
      projectId: projectId || null,
      timestamp: new Date().toISOString()
    });

    console.log('[Chat API]: New message received:', { agent, message });
    res.json({ success: true, message: newMessage });
    
    // Broadcast to WebSocket clients
    broadcastChatMessage(newMessage);
  } catch (err) {
    console.error('[API Error]', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/chat/send - Send a message and get response (for non-WebSocket clients)
app.post('/api/chat/send', async (req, res) => {
  try {
    const { agent, message } = req.body;
    if (!agent || !message) {
      return res.status(400).json({ error: 'Missing agent or message' });
    }

    // Store the user's message
    appendChatMessage({
      agent,
      message,
      timestamp: new Date().toISOString()
    });

    console.log(`[Chat API]: ${agent} asked: "${message}"`);
    
    // For now, return a simple echo response
    // TODO: Connect to actual AI agent for intelligent responses
    const responseText = `I'm the ${agent} agent. You said: "${message}". (Real AI integration coming soon!)`;
    
    appendChatMessage({
      agent: `${agent}-response`,
      message: responseText,
      timestamp: new Date().toISOString()
    });

    res.json({ success: true, response: responseText });
  } catch (err) {
    console.error('[API Error]', err);
    res.status(500).json({ error: err.message });
  }
});


// ============================================
// WEBSOCKET SUPPORT FOR REAL-TIME CHAT
// ============================================
import http from 'http';
import { WebSocketServer } from 'ws';

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws/chat' });

// Store connected clients
let clients = new Set();

wss.on('connection', (ws) => {
  console.log('[WebSocket] Client connected');
  clients.add(ws);

  ws.on('close', () => {
    console.log('[WebSocket] Client disconnected');
    clients.delete(ws);
  });
});

// Function to broadcast chat messages to all connected clients
export function broadcastChatMessage(message) {
  const data = JSON.stringify({ type: 'chat', message });
  clients.forEach((client) => {
    if (client.readyState === 1) { // WebSocket.OPEN
      client.send(data);
    }
  });
}

server.listen(PORT, () => {
  console.log(`[Web Server] ðŸŒ Kanban UI running at http://localhost:${PORT}`);
  console.log(`             â†ªï¸  Open your browser to see the board!`);
});

console.log('[System] All systems running.');
console.log('[System] Press Ctrl+C to stop.');
