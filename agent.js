import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
dotenv.config();

import { readKanban } from './filelock.js';
import AgentCommunication, { AGENT_STATUS, MESSAGE_TYPES } from './agent-communication.js';

class Agent {
  constructor(name, role, orchestrator) {
    this.name = name;
    this.role = role;
    this.orchestrator = orchestrator;
    this.currentTask = null;
    this.isWorking = false;
    this.workCycle = 0;
    
    // Initialize communication layer
    this.comm = new AgentCommunication();
    this.comm.registerAgent(name, role);
  }

  async start() {
    console.log(`[${this.name}] Agent started as ${this.role}`);
    
    // Main polling loop for finding tasks
    const pollInterval = setInterval(async () => {
      if (this.isWorking) return;
      
      try {
        await this.findAndTakeTask();
      } catch (err) {
        console.error(`[${this.name}] Error in poll loop:`, err);
      }
    }, 3000);
    
    this.pollInterval = pollInterval;
  }

  stop() {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
    }
  }

  async findAndTakeTask() {
    const kanbanData = readKanban();
    
    if (!kanbanData || !kanbanData.tasks) return;
    
    // Find tasks assigned to this agent OR in backlog with no agent (if we can take it)
    const myTasks = kanbanData.tasks.filter(task => {
      const isAssignedToMe = task.agent === this.name;
      const isInBacklogUnassigned = task.column === 'backlog' && task.agent === null;
      
      // Don't take tasks that user manually placed
      if (task.manuallyPlaced) return false;
      
      return (isAssignedToMe || isInBacklogUnassigned) && 
             task.column !== 'done' && 
             task.column !== 'review' &&
             this.areDependenciesMet(task, kanbanData);
    });
    
    if (myTasks.length === 0) return;
    
    // Sort by priority and status
    const priorityOrder = { high: 0, medium: 1, low: 2 };
    const columnPriority = { backlog: 0, assigned: 1, in_progress: 2, blocked: 3 };
    myTasks.sort((a, b) => {
      const colDiff = (columnPriority[a.column] || 99) - (columnPriority[b.column] || 99);
      if (colDiff !== 0) return colDiff;
      return priorityOrder[a.priority] - priorityOrder[b.priority];
    });
    
    const task = myTasks[0];
    console.log(`[${this.name}] Taking task: "${task.title}" (${task.id}) from ${task.column}`);
    
    await this.takeTask(task);
  }

  areDependenciesMet(task, kanbanData) {
    if (!task.dependencies || task.dependencies.length === 0) return true;
    
    for (const depId of task.dependencies) {
      const depTask = kanbanData.tasks.find(t => t.id === depId);
      if (!depTask || depTask.column !== 'done') {
        return false;
      }
    }
    return true;
  }

  async takeTask(task) {
    this.currentTask = task;
    this.isWorking = true;
    this.workCycle++;
    
    // Track the column we started with - to detect if user manually moved it
    this.taskOriginalColumn = task.column;
    this.taskWasManuallyPlaced = task.manuallyPlaced || false;
    
    // Update agent status in communication layer
    this.comm.updateAgentStatus(this.name, {
      status: AGENT_STATUS.WORKING,
      currentTaskId: task.id
    });
    
    // If task is in backlog or assigned AND not manually placed, move to in_progress first
    if ((task.column === 'backlog' || task.column === 'assigned') && !task.manuallyPlaced) {
      this.emit({
        to: 'in_progress',
        reason: `${this.name} agent started working on this task`,
        artifacts: [],
        blockerType: null
      });
    }
    
    await this.doWork(task);
  }

  async doWork(task) {
    console.log(`[${this.name}] Analyzing task "${task.title}"...`);
    
    // Simulate thinking time (1-3 seconds)
    await new Promise(resolve => setTimeout(resolve, Math.random() * 2000 + 1000));
    
    // CRITICAL: Check if user manually moved this task while we were working
    const currentKanban = readKanban();
    const currentTaskData = currentKanban?.tasks.find(t => t.id === task.id);
    
    if (currentTaskData && currentTaskData.manuallyPlaced && !this.taskWasManuallyPlaced) {
      console.log(`[${this.name}] ⚠️  Task was manually moved to ${currentTaskData.column} - respecting user's choice`);
      // User manually moved it while we were working - STOP and respect their placement
      this.currentTask = null;
      this.isWorking = false;
      return;
    }
    
    if (currentTaskData && currentTaskData.column !== this.taskOriginalColumn && !currentTaskData.manuallyPlaced) {
      console.log(`[${this.name}] ⚠️  Task column changed from ${this.taskOriginalColumn} to ${currentTaskData.column} - aborting`);
      // Column changed (maybe another agent moved it) - stop working
      this.currentTask = null;
      this.isWorking = false;
      return;
    }
    
    // Decision logic based on role, progress, and randomness
    const stepsCompleted = task.step || 0;
    const totalSteps = task.totalSteps || 1;
    const completionRatio = stepsCompleted / totalSteps;
    
    // Generate intelligent response based on context
    let response;
    
    if (this.role === 'Backend Engineer') {
      response = this.backendDecision(task, completionRatio);
    } else if (this.role === 'Frontend Engineer') {
      response = this.frontendDecision(task, completionRatio);
    } else if (this.role === 'QA Engineer') {
      response = this.qaDecision(task, completionRatio);
    } else {
      response = this.genericDecision(task, completionRatio);
    }
    
    console.log(`[${this.name}] Decision:`, response.status, '-', response.reason);
    
    // Double-check task hasn't been manually moved before emitting
    const finalKanban = readKanban();
    const finalTaskData = finalKanban?.tasks.find(t => t.id === task.id);
    if (finalTaskData && finalTaskData.manuallyPlaced) {
      console.log(`[${this.name}] 🛑 Task marked as manually placed - NOT emitting move event`);
      this.currentTask = null;
      this.isWorking = false;
      return;
    }
    
    // Determine target column
    let targetColumn;
    if (response.status === 'done') {
      if (this.role === 'QA Engineer') {
        targetColumn = 'done';
      } else {
        targetColumn = 'review';
      }
    } else {
      targetColumn = 'blocked';
    }
    
    // Write placeholder files for artifacts
    if (response.artifacts && Array.isArray(response.artifacts)) {
      for (const artifactPath of response.artifacts) {
        const fullPath = path.join(process.cwd(), artifactPath);
        const artifactParent = path.dirname(fullPath);
        
        if (!fs.existsSync(artifactParent)) {
          fs.mkdirSync(artifactParent, { recursive: true });
        }
        
        fs.writeFileSync(
          fullPath,
          `// Generated by ${this.name} agent for task: ${task.title}\n` +
          `// Created at: ${new Date().toISOString()}\n` +
          `// Role: ${this.role}\n`,
          'utf8'
        );
      }
    }
    
    this.emit({
      to: targetColumn,
      reason: response.reason || 'No reason provided',
      artifacts: response.artifacts || [],
      blockerType: response.blockerType || null
    });
    
    // Small delay before being available for next task
    await new Promise(resolve => setTimeout(resolve, 1500));
    
    this.currentTask = null;
    this.isWorking = false;
  }
  
  backendDecision(task, completionRatio) {
    const randomProgress = Math.random();
    const willSucceed = (completionRatio >= 0.6 && randomProgress > 0.3) || (completionRatio < 0.5 && randomProgress > 0.4);
    
    if (willSucceed) {
      // Update agent status back to idle before completing
      this.comm.updateAgentStatus(this.name, {
        status: AGENT_STATUS.IDLE,
        currentTaskId: null,
        blockerReason: null
      });
      const reasons = [
        `Completed API endpoint implementation for ${task.title.toLowerCase()}`,
        `Database schema migration finished successfully`,
        `Integration tests passed, code merged to main branch`,
        `Performance optimization completed - 40% improvement achieved`,
        `Code review feedback addressed and deployed`
      ];
      const artifacts = [
        `artifacts/backend/${task.id.substring(0,8)}-implementation.js`,
        `artifacts/backend/${task.id.substring(0,8)}-tests.js`
      ];
      
      return {
        status: 'done',
        reason: reasons[Math.floor(Math.random() * reasons.length)],
        blockerType: null,
        artifacts: Math.random() > 0.3 ? artifacts : [],
        nextStep: 'Ready for code review'
      };
    } else {
      const blockers = [
        { type: 'human', reason: `Need architectural decision from tech lead regarding ${task.title.toLowerCase()}` },
        { type: 'tool', reason: 'Database connection pool exhausted - need infrastructure support' },
        { type: 'error', reason: 'Integration test failing intermittently - investigating race condition' }
      ];
      const block = blockers[Math.floor(Math.random() * blockers.length)];
      
      // Update agent status to blocked
      this.comm.updateAgentStatus(this.name, {
        status: AGENT_STATUS.BLOCKED,
        blockerReason: block.reason
      });
      
      // Notify other agents about the blocker (multi-agent awareness)
      const suggestedHelpers = this.getSuggestedHelpers(task);
      if (suggestedHelpers.length > 0) {
        this.comm.notifyBlocker({
          fromAgent: this.name,
          taskId: task.id,
          blockerReason: block.reason,
          suggestedHelpers
        });
      }
      
      return {
        status: 'blocked',
        reason: block.reason,
        blockerType: block.type,
        artifacts: [],
        nextStep: 'Waiting for dependency resolution'
      };
    }
  }
  
  /**
   * Get suggested helper agents based on task context
   */
  getSuggestedHelpers(task) {
    const helpers = [];
    
    // Backend tasks might need Frontend help or vice versa
    if (this.role === 'Backend Engineer') {
      helpers.push('Frontend Engineer');
    } else if (this.role === 'Frontend Engineer') {
      helpers.push('Backend Engineer');
    }
    
    // Technical lead always available for architectural decisions
    if (!helpers.includes('Tech Lead')) {
      helpers.push('Tech Lead');
    }
    
    return helpers;
  }
  
  frontendDecision(task, completionRatio) {
    const randomProgress = Math.random();
    const willSucceed = (completionRatio >= 0.5 && randomProgress > 0.25) || (completionRatio < 0.5 && randomProgress > 0.45);
    
    if (willSucceed) {
      const reasons = [
        `UI components for ${task.title.toLowerCase()} completed and responsive`,
        `Accessibility audit passed - WCAG 2.1 AA compliant`,
        `State management refactored - improved performance by 35%`,
        `Cross-browser testing complete, all edge cases handled`
      ];
      const artifacts = [
        `artifacts/frontend/${task.id.substring(0,8)}-components.jsx`,
        `artifacts/frontend/${task.id.substring(0,8)}-styles.css`
      ];
      
      return {
        status: 'done',
        reason: reasons[Math.floor(Math.random() * reasons.length)],
        blockerType: null,
        artifacts: Math.random() > 0.4 ? artifacts : [],
        nextStep: 'Ready for UI review'
      };
    } else {
      const blockers = [
        { type: 'human', reason: `Waiting for design approval on ${task.title.toLowerCase()} mockups` },
        { type: 'tool', reason: 'Storybook build failing - dependency version conflict' }
      ];
      const block = blockers[Math.floor(Math.random() * blockers.length)];
      
      // Update agent status to blocked
      this.comm.updateAgentStatus(this.name, {
        status: AGENT_STATUS.BLOCKED,
        blockerReason: block.reason
      });
      
      // Notify other agents about the blocker (multi-agent awareness)
      const suggestedHelpers = this.getSuggestedHelpers(task);
      if (suggestedHelpers.length > 0) {
        this.comm.notifyBlocker({
          fromAgent: this.name,
          taskId: task.id,
          blockerReason: block.reason,
          suggestedHelpers
        });
      }
      
      return {
        status: 'blocked',
        reason: block.reason,
        blockerType: block.type,
        artifacts: [],
        nextStep: 'Waiting for dependency resolution'
      };
    }
  }
  
  qaDecision(task, completionRatio) {
    // QA is more likely to succeed when reviewing completed work
    const willSucceed = Math.random() > 0.25; // 75% success rate
    
    if (willSucceed) {
      const reasons = [
        `All test cases passed for ${task.title.toLowerCase()} - ready to ship`,
        `Integration testing complete, no regressions detected`,
        `Performance benchmarks met: API response < 200ms, page load < 2s`,
        `Security scan clean, no vulnerabilities found`
      ];
      const artifacts = [
        `artifacts/qa/${task.id.substring(0,8)}-test-results.json`,
        `artifacts/qa/${task.id.substring(0,8)}-coverage-report.html`
      ];
      
      return {
        status: 'done',
        reason: reasons[Math.floor(Math.random() * reasons.length)],
        blockerType: null,
        artifacts: Math.random() > 0.2 ? artifacts : [],
        nextStep: 'Task approved for release'
      };
    } else {
      const blockers = [
        { type: 'human', reason: `Found critical bug in ${task.title.toLowerCase()} - reverted to review` },
        { type: 'error', reason: 'Test environment unavailable - CI/CD pipeline issue' }
      ];
      const block = blockers[Math.floor(Math.random() * blockers.length)];
      
      // Update agent status to blocked
      this.comm.updateAgentStatus(this.name, {
        status: AGENT_STATUS.BLOCKED,
        blockerReason: block.reason
      });
      
      return {
        status: 'blocked',
        reason: block.reason,
        blockerType: block.type,
        artifacts: [`artifacts/qa/${task.id.substring(0,8)}-bug-report.md`],
        nextStep: 'Bug reported to development team'
      };
    }
  }
  
  genericDecision(task, completionRatio) {
    const willSucceed = Math.random() > 0.5;
    
    if (willSucceed) {
      return {
        status: 'done',
        reason: `Work on ${task.title.toLowerCase()} completed successfully`,
        blockerType: null,
        artifacts: [`artifacts/${this.name.toLowerCase()}/${task.id.substring(0,8)}-output.md`],
        nextStep: 'Ready for review'
      };
    } else {
      // Update agent status to blocked
      this.comm.updateAgentStatus(this.name, {
        status: AGENT_STATUS.BLOCKED,
        blockerReason: `Encountered unexpected issue with ${task.title.toLowerCase()}`
      });
      
      return {
        status: 'blocked',
        reason: `Encountered unexpected issue with ${task.title.toLowerCase()}`,
        blockerType: 'error',
        artifacts: [],
        nextStep: 'Investigating root cause'
      };
    }
  }

  /**
   * Receive a message from another agent or external system
   * Wrapper around communication layer for cleaner Agent API
   */
  receiveMessage(message) {
    console.log(`[${this.name}] Received message:`, message.type || 'unknown');
    
    // Log the message with context
    const logMsg = {
      fromAgent: message.fromAgent,
      type: message.type,
      content: message.content?.substring(0, 100) + '...',
      timestamp: new Date().toISOString()
    };
    console.log(`[${this.name}] Message details:`, JSON.stringify(logMsg));
    
    // Use the communication layer to process incoming messages
    this.comm.receiveMessage(this.name, message);
    
    return { acknowledged: true, timestamp: Date.now() };
  }

  /**
   * Respond to a request from another agent
   * Wrapper around communication layer's respond method
   */
  async respondToRequest(request, response) {
    console.log(`[${this.name}] Responding to request from ${request.fromAgent}:`, request.type);
    
    // Validate required fields
    if (!response || typeof response !== 'object') {
      throw new Error('Response must be a valid object');
    }
    
    // Ensure response has proper structure
    const formattedResponse = {
      fromAgent: this.name,
      toAgent: request.fromAgent,
      inReplyTo: request.id || null,
      type: MESSAGE_TYPES.RESPONSE,
      content: response.content || JSON.stringify(response),
      timestamp: Date.now(),
      ...response
    };
    
    // Use communication layer to send the response
    await this.comm.respond(formattedResponse);
    
    console.log(`[${this.name}] Response sent successfully`);
    return { sent: true, timestamp: Date.now() };
  }

  emit(eventData) {
    const event = {
      type: 'MOVE_CARD',
      taskId: this.currentTask.id,
      agentName: this.name,
      ...eventData
    };
    
    console.log(`[${this.name}] → ${eventData.to}: ${eventData.reason}`);
    this.orchestrator.receiveEvent(event);
  }
}

export default Agent;
