import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import dotenv from 'dotenv';
dotenv.config();

import { readKanban, writeKanban } from './filelock.js';
import { gitCommit } from './git-utils.js';
import { initTaskFile, appendProgress, updateArtifacts } from './taskfiles.js';

class Orchestrator {
  constructor() {
    this.eventQueue = [];
    this.isRunning = false;
    this.pollInterval = null;
    this.MAX_EVENT_LOG = parseInt(process.env.MAX_EVENT_LOG) || 100;
    
    this.initKanban();
  }

  initKanban() {
    const kanbanPath = path.join(process.cwd(), 'kanban.json');
    
    if (!fs.existsSync(kanbanPath)) {
      console.log('Creating initial kanban.json with seed tasks...');
      
      // Use direct write for initial creation - no lock needed since nothing else is writing yet
      const now = new Date().toISOString();
      const taskId1 = uuidv4();
      const taskId2 = uuidv4();
      
      const seedData = {
        columns: ["backlog", "assigned", "in_progress", "blocked", "review", "done"],
        tasks: [
          {
            id: taskId1,
            title: "Initialize repo and CI/CD",
            description: "Set up the git repository, configure CI/CD pipelines for automated testing and deployment.",
            column: "done",
            agent: "DevOps",
            priority: "high",
            dependencies: [],
            step: 3,
            totalSteps: 3,
            blockerType: null,
            artifacts: ["artifacts/devops/.github/workflows/ci.yml", "artifacts/devops/README.md"],
            progressLog: [
              { timestamp: now, agent: "DevOps", from: "backlog", to: "in_progress", reason: "DevOps agent started working on this task", artifacts: [], blockerType: null },
              { timestamp: now, agent: "DevOps", from: "in_progress", to: "done", reason: "CI/CD pipeline configured and repo initialized successfully", artifacts: ["artifacts/devops/.github/workflows/ci.yml", "artifacts/devops/README.md"], blockerType: null }
            ],
            createdAt: now,
            updatedAt: now
          },
          {
            id: taskId2,
            title: "Design REST API routes",
            description: "Design and document all REST API endpoints for the application including authentication, resources, and error handling.",
            column: "in_progress",
            agent: "Backend",
            priority: "high",
            dependencies: [],
            step: 2,
            totalSteps: 5,
            blockerType: null,
            artifacts: ["artifacts/backend/api-routes.md", "artifacts/backend/openapi-spec.yml"],
            progressLog: [
              { timestamp: now, agent: "Backend", from: "backlog", to: "in_progress", reason: "Backend agent started working on this task", artifacts: [], blockerType: null },
              { timestamp: now, agent: "Backend", from: "in_progress", to: "in_progress", reason: "Drafted initial API route structure — /auth, /users, /resources endpoints defined", artifacts: ["artifacts/backend/api-routes.md"], blockerType: null },
              { timestamp: now, agent: "Backend", from: "in_progress", to: "in_progress", reason: "OpenAPI spec scaffolded with request/response schemas", artifacts: ["artifacts/backend/openapi-spec.yml"], blockerType: null }
            ],
            createdAt: now,
            updatedAt: now
          },
          {
            id: uuidv4(),
            title: "Build component library",
            description: "Create a reusable React component library with buttons, forms, modals, and layout components.",
            column: "assigned",
            agent: "Frontend",
            priority: "medium",
            dependencies: [taskId1],
            step: 0,
            totalSteps: 4,
            blockerType: null,
            artifacts: [],
            progressLog: [
              { timestamp: now, agent: "Frontend", from: "backlog", to: "assigned", reason: "Assigned to Frontend agent — waiting for CI/CD to be ready", artifacts: [], blockerType: null }
            ],
            createdAt: now,
            updatedAt: now
          },
          {
            id: uuidv4(),
            title: "Write auth unit tests",
            description: "Write comprehensive unit tests for authentication module including login, logout, token refresh, and password reset.",
            column: "backlog",
            agent: null,
            priority: "medium",
            dependencies: [taskId2],
            step: 0,
            totalSteps: 2,
            blockerType: null,
            artifacts: [],
            progressLog: [],
            createdAt: now,
            updatedAt: now
          }
        ],
        eventLog: []
      };
      
      // Create markdown files first (uses progressLog for initial content)
      for (const task of seedData.tasks) {
        initTaskFile(task);
      }

      // Strip progressLog before persisting — kanban.json stays lean
      const persistData = {
        ...seedData,
        tasks: seedData.tasks.map(({ progressLog, ...t }) => t)
      };

      // Direct write for initial seed - no lock contention yet
      fs.writeFileSync(kanbanPath, JSON.stringify(persistData, null, 2), 'utf8');
      console.log('✓ Initial kanban.json and task markdown files created');

      gitCommit('initial: seed kanban board with 4 tasks');
    }

    // Always ensure markdown files exist for all current tasks (idempotent)
    const existing = readKanban();
    if (existing && existing.tasks) {
      for (const task of existing.tasks) {
        initTaskFile(task);
      }
    }
  }

  receiveEvent(event) {
    this.eventQueue.push(event);
    console.log(`[Orchestrator] Event queued: ${event.type} for task ${event.taskId}`);
  }

  start() {
    if (this.isRunning) return;
    
    this.isRunning = true;
    const pollIntervalMs = parseInt(process.env.POLL_INTERVAL_MS) || 500;
    
    console.log(`[Orchestrator] Starting event processing loop (${pollIntervalMs}ms interval)`);
    
    this.pollInterval = setInterval(() => {
      while (this.eventQueue.length > 0) {
        const event = this.eventQueue.shift();
        this.processEvent(event).catch(err => {
          console.error('[Orchestrator] Error processing event:', err);
        });
      }
    }, pollIntervalMs);
  }

  stop() {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
    this.isRunning = false;
  }

  async processEvent(event) {
    const kanbanData = readKanban();
    
    if (!kanbanData) {
      console.error(`[Orchestrator] Could not read kanban.json`);
      return;
    }
    
    const task = kanbanData.tasks.find(t => t.id === event.taskId);
    
    if (!task) {
      console.error(`[Orchestrator] Task not found: ${event.taskId}`);
      return;
    }
    
    // CRITICAL FIX: Skip agent events for manually placed tasks
    // This prevents "ejection" when user drags a card while agent is working
    if (task.manuallyPlaced && event.type === 'MOVE_CARD') {
      console.log(`[Orchestrator] ⏭️  Skipping MOVE_CARD for task ${event.taskId} - manually placed by user`);
      return;
    }
    
    // Store original values for logging
    const originalColumn = task.column;
    const originalTo = event.to;
    
    // VALIDATION A: Dependency check
    if (task.dependencies && task.dependencies.length > 0) {
      const unfinishedDeps = [];
      for (const depId of task.dependencies) {
        const depTask = kanbanData.tasks.find(t => t.id === depId);
        if (!depTask || depTask.column !== 'done') {
          if (depTask) {
            unfinishedDeps.push(depTask.title);
          }
        }
      }
      
      if (unfinishedDeps.length > 0) {
        console.log(`[Orchestrator] Overriding move: dependencies not met for "${task.title}"`);
        event.to = 'blocked';
        event.blockerType = 'task_dep';
        event.reason = `Waiting for: ${unfinishedDeps.join(', ')}`;
      }
    }
    
    // VALIDATION B: Done-column guard
    if (event.to === 'done' && event.agentName !== 'QA') {
      console.log(`[Orchestrator] Rerouting to review: Only QA can mark done`);
      event.to = 'review';
      event.reason = 'Only QA can mark done. Rerouted to review.';
    }
    
    // APPLY MOVE
    task.column = event.to;
    task.agent = event.agentName;
    task.blockerType = event.blockerType || null;

    if (event.artifacts && Array.isArray(event.artifacts)) {
      for (const artifact of event.artifacts) {
        if (!task.artifacts.includes(artifact)) {
          task.artifacts.push(artifact);
        }
      }
    }

    const moveTimestamp = new Date().toISOString();
    task.updatedAt = moveTimestamp;

    // Append progress entry to the task's markdown file
    appendProgress(task.id, {
      timestamp: moveTimestamp,
      agent: event.agentName || 'System',
      from: originalColumn,
      to: event.to,
      reason: event.reason || '',
      artifacts: event.artifacts || [],
      blockerType: event.blockerType || null
    });
    if (event.artifacts && event.artifacts.length > 0) {
      updateArtifacts(task.id, task.artifacts);
    }
    
    // Add event to log
    const eventRecord = {
      ...event,
      timestamp: new Date().toISOString(),
      from: originalColumn
    };
    kanbanData.eventLog.push(eventRecord);
    
    if (kanbanData.eventLog.length > this.MAX_EVENT_LOG) {
      kanbanData.eventLog = kanbanData.eventLog.slice(-this.MAX_EVENT_LOG);
    }
    
    // SIDE EFFECT A: Auto-unblock tasks when dependencies are done
    if (event.to === 'done') {
      const blockedTasks = kanbanData.tasks.filter(t => t.column === 'blocked' && t.blockerType === 'task_dep');
      
      for (const blockedTask of blockedTasks) {
        let allDepsDone = true;
        for (const depId of blockedTask.dependencies || []) {
          const depTask = kanbanData.tasks.find(t => t.id === depId);
          if (!depTask || depTask.column !== 'done') {
            allDepsDone = false;
            break;
          }
        }
        
        if (allDepsDone && blockedTask.id !== task.id) {
          console.log(`[Orchestrator] Auto-unblocked: "${blockedTask.title}"`);
          blockedTask.column = 'assigned';
          blockedTask.blockerType = null;
          blockedTask.updatedAt = new Date().toISOString();
        }
      }
    }
    
    // SIDE EFFECT B: Log review notification
    if (event.to === 'review') {
      console.log(`[Orchestrator] QA agent should pick up task: "${task.title}"`);
    }
    
    // PERSIST
    try {
      await writeKanban(kanbanData);
      const commitMessage = `agent[${event.agentName}]: ${event.taskId.substring(0, 8)} → ${event.to} — ${event.reason}`;
      gitCommit(commitMessage);
    } catch (err) {
      console.error(`[Orchestrator] Error persisting changes:`, err);
    }
  }
}

export default Orchestrator;
