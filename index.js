import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

import Orchestrator from './orchestrator.js';
import Agent from './agent.js';
import { renderBoard } from './display.js';
import { readKanban, writeKanban } from './filelock.js';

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

// API: Get current kanban state
app.get('/api/kanban', async (req, res) => {
  try {
    const data = readKanban();
    if (!data) {
      return res.status(500).json({ error: 'Failed to read kanban data' });
    }

    // Transform flat task list into state-keyed structure for web UI
    const transformed = {};
    
    // Initialize all states as empty arrays
    if (data.columns && Array.isArray(data.columns)) {
      data.columns.forEach(state => { transformed[state] = []; });
    }
    
    // Distribute tasks into their respective states
    if (data.tasks && Array.isArray(data.tasks)) {
      data.tasks.forEach(task => {
        const state = task.column || 'backlog';
        if (!transformed[state]) transformed[state] = [];
        transformed[state].push(task);
      });
    }
    
    // Copy over event log (use both names for compatibility)
    if (data.eventLog) {
      transformed.events = { recent: data.eventLog };
      transformed.eventLog = data.eventLog;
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

    const validStates = ['backlog', 'assigned', 'in_progress', 'blocked', 'review', 'done'];
    if (!validStates.includes(state)) {
      return res.status(400).json({ error: 'Invalid state. Must be one of: ' + validStates.join(', ') });
    }

    const kanban = readKanban();
    let sourceState = null;

    // Find the task in flat tasks array (kanban.json stores data as {tasks: [...], columns: [...]})
    const taskIndex = kanban.tasks.findIndex(t => t.id === taskId);

    if (taskIndex === -1) {
      return res.status(404).json({ error: 'Task not found' });
    }

    // Get old column and update to new state
    sourceState = kanban.tasks[taskIndex].column;
    kanban.tasks[taskIndex].column = state;
    
    // Mark as manually placed — agents will NOT auto-move these tasks
    kanban.tasks[taskIndex].manuallyPlaced = true;
    
    // Update timestamp
    kanban.tasks[taskIndex].updatedAt = new Date().toISOString();

    // Add event log
    const now = new Date().toISOString();
    if (!kanban.eventLog) kanban.eventLog = [];
    kanban.eventLog.push({
      type: 'MOVE_CARD',
      taskId,
      from: sourceState,
      to: state,
      timestamp: now
    });

    // Keep only last 50 events
    if (kanban.eventLog.length > 50) {
      kanban.eventLog = kanban.eventLog.slice(-50);
    }

    await writeKanban(kanban);
    
    console.log(`[API] Moved task "${kanban.tasks[taskIndex].title}" from ${sourceState} to ${state}`);
    res.json({ success: true, sourceState, targetState: state });
  } catch (err) {
    console.error('[API Error]', err);
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`[Web Server] 🌐 Kanban UI running at http://localhost:${PORT}`);
  console.log(`             ↪️  Open your browser to see the board!`);
});

console.log('[System] All systems running.');
console.log('[System] Press Ctrl+C to stop.');
