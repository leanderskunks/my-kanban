/**
 * Agent Communication Layer
 * 
 * Implements protocol for agents to receive messages, send responses,
 * handle multi-agent conversations, message routing, and agent status tracking.
 */

import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';

// Default paths - can be overridden
const DEFAULT_COMMUNICATION_DIR = path.join(process.cwd(), '.agent-communication');
let COMMUNICATION_DIR = process.env.AGENT_COMM_PATH || DEFAULT_COMMUNICATION_DIR;
const AGENTS_FILE = path.join(COMMUNICATION_DIR, 'agents.json');
const MESSAGES_FILE = path.join(COMMUNICATION_DIR, 'messages.json');
const CONVERSATIONS_FILE = path.join(COMMUNICATION_DIR, 'conversations.json');

/**
 * Agent Status States
 */
export const AGENT_STATUS = {
  IDLE: 'idle',
  WORKING: 'working',
  BLOCKED: 'blocked',
  OFFLINE: 'offline'
};

/**
 * Message Types for inter-agent communication
 */
export const MESSAGE_TYPES = {
  DIRECT: 'direct',           // Direct message between two agents
  CHANNEL: 'channel',         // Broadcast to a channel/group
  SYSTEM: 'system',           // System notifications
  REQUEST: 'request',         // Request for help/action
  RESPONSE: 'response',       // Response to a request
  BLOCKER_NOTIFICATION: 'blocker_notification'  // Notify about blocked task
};

/**
 * AgentState - tracks individual agent state
 */
class AgentState {
  constructor(name, role = null) {
    this.name = name;
    this.role = role || name;
    this.status = AGENT_STATUS.IDLE;
    this.currentTaskId = null;
    this.lastHeartbeat = new Date().toISOString();
    this.blockerReason = null;
    this.metadata = {};
  }

  toJSON() {
    return {
      name: this.name,
      role: this.role,
      status: this.status,
      currentTaskId: this.currentTaskId,
      lastHeartbeat: this.lastHeartbeat,
      blockerReason: this.blockerReason,
      metadata: this.metadata
    };
  }
}

/**
 * Message - represents a communication message
 */
class Message {
  constructor({
    id = uuidv4(),
    type = MESSAGE_TYPES.DIRECT,
    fromAgent,
    toAgent,
    channel,
    content,
    contextTaskId = null,
    conversationId = null,
    timestamp = new Date().toISOString()
  }) {
    this.id = id;
    this.type = type;
    this.fromAgent = fromAgent;
    this.toAgent = toAgent;      // For direct messages
    this.channel = channel;      // For channel broadcasts
    this.content = content;
    this.contextTaskId = contextTaskId;
    this.conversationId = conversationId;
    this.timestamp = timestamp;
    this.readBy = [];            // Track who has read the message
  }

  toJSON() {
    return {
      id: this.id,
      type: this.type,
      fromAgent: this.fromAgent,
      toAgent: this.toAgent,
      channel: this.channel,
      content: this.content,
      contextTaskId: this.contextTaskId,
      conversationId: this.conversationId,
      timestamp: this.timestamp,
      readBy: this.readBy
    };
  }
}

/**
 * Conversation - maintains a thread of related messages
 */
class Conversation {
  constructor({
    id = uuidv4(),
    participants,              // Array of agent names or channels
    type = 'direct',           // 'direct' (2 agents) or 'group'
    contextTaskId = null,
    title = null,
    createdAt = new Date().toISOString()
  }) {
    this.id = id;
    this.participants = participants;
    this.type = type;
    this.contextTaskId = contextTaskId;
    this.title = title || `Conversation between ${participants.join(', ')}`;
    this.createdAt = createdAt;
    this.updatedAt = createdAt;
    this.messageIds = [];       // References to message IDs
  }

  toJSON() {
    return {
      id: this.id,
      participants: this.participants,
      type: this.type,
      contextTaskId: this.contextTaskId,
      title: this.title,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
      messageIds: this.messageIds
    };
  }
}

/**
 * AgentCommunication - main class managing all agent communication
 */
class AgentCommunication {
  constructor(customPath = null) {
    if (customPath) {
      COMMUNICATION_DIR = customPath;
    }
    
    this.commDir = COMMUNICATION_DIR;
    this.agentsFile = path.join(COMMUNICATION_DIR, 'agents.json');
    this.messagesFile = path.join(COMMUNICATION_DIR, 'messages.json');
    this.conversationsFile = path.join(COMMUNICATION_DIR, 'conversations.json');
    
    this.init();
  }

  /**
   * Initialize communication infrastructure
   */
  init() {
    if (!fs.existsSync(this.commDir)) {
      fs.mkdirSync(this.commDir, { recursive: true });
    }

    // Load or initialize agents registry
    if (fs.existsSync(this.agentsFile)) {
      this.agents = JSON.parse(fs.readFileSync(this.agentsFile, 'utf8'));
    } else {
      this.agents = {};
      this.saveAgents();
    }

    // Load or initialize messages store
    if (fs.existsSync(this.messagesFile)) {
      this.messages = JSON.parse(fs.readFileSync(this.messagesFile, 'utf8'));
    } else {
      this.messages = [];
      this.saveMessages();
    }

    // Load or initialize conversations store
    if (fs.existsSync(this.conversationsFile)) {
      this.conversations = JSON.parse(fs.readFileSync(this.conversationsFile, 'utf8'));
    } else {
      this.conversations = {};
      this.saveConversations();
    }
  }

  /**
   * Register an agent in the system
   */
  registerAgent(name, role = null) {
    if (!this.agents[name]) {
      const agentState = new AgentState(name, role);
      this.agents[name] = agentState.toJSON();
      console.log(`[Communication] Registered agent: ${name} (${role || name})`);
    }
    this.saveAgents();
    return this.agents[name];
  }

  /**
   * Update agent status
   */
  updateAgentStatus(agentName, updates = {}) {
    if (!this.agents[agentName]) {
      console.warn(`[Communication] Cannot update unknown agent: ${agentName}`);
      return null;
    }

    const agent = this.agents[agentName];
    
    // Merge updates into agent state
    Object.assign(agent, updates);
    agent.lastHeartbeat = new Date().toISOString();
    
    console.log(`[Communication] Updated ${agentName}:`, updates);
    this.saveAgents();
    return agent;
  }

  /**
   * Get agent status by name
   */
  getAgentStatus(agentName) {
    return this.agents[agentName] || null;
  }

  /**
   * Get all agents with a specific status
   */
  getAgentsByStatus(status) {
    return Object.entries(this.agents)
      .filter(([_, state]) => state.status === status)
      .map(([name, _]) => name);
  }

  /**
   * Get all agents by role
   */
  getAgentsByRole(role) {
    return Object.entries(this.agents)
      .filter(([_, state]) => state.role === role)
      .map(([name, _]) => name);
  }

  /**
   * Get agent summary (for status display)
   */
  getAgentSummary() {
    const summary = {};
    
    for (const [name, state] of Object.entries(this.agents)) {
      if (!summary[state.status]) {
        summary[state.status] = [];
      }
      summary[state.status].push({
        name,
        role: state.role,
        currentTaskId: state.currentTaskId,
        blockerReason: state.blockerReason
      });
    }
    
    return summary;
  }

  /**
   * Send a message from one agent to another
   */
  sendMessage({
    fromAgent,
    toAgent = null,
    channel = null,
    content,
    type = MESSAGE_TYPES.DIRECT,
    contextTaskId = null,
    conversationId = null
  }) {
    // Validate sender exists
    if (!this.agents[fromAgent]) {
      throw new Error(`Sender agent not registered: ${fromAgent}`);
    }

    // Determine message type based on recipients
    let effectiveType = type;
    if (channel && !toAgent) {
      effectiveType = MESSAGE_TYPES.CHANNEL;
    } else if (!channel && toAgent) {
      effectiveType = MESSAGE_TYPES.DIRECT;
    }

    const message = new Message({
      fromAgent,
      toAgent,
      channel,
      content,
      type: effectiveType,
      contextTaskId,
      conversationId
    });

    this.messages.push(message.toJSON());
    
    // Trim old messages if too many (keep last 1000)
    if (this.messages.length > 1000) {
      this.messages = this.messages.slice(-1000);
    }

    console.log(`[Communication] Message sent: ${fromAgent} → ${toAgent || channel}`);
    this.saveMessages();
    return message.id;
  }

  /**
   * Request help from another agent
   */
  requestHelp({
    fromAgent,
    toAgent,
    content,
    contextTaskId = null
  }) {
    // Create or find existing conversation between these agents
    let conversationId = this.getOrCreateConversation(
      [fromAgent, toAgent],
      'direct',
      contextTaskId
    );

    const messageId = this.sendMessage({
      fromAgent,
      toAgent,
      content: `[REQUEST HELP]\n${content}`,
      type: MESSAGE_TYPES.REQUEST,
      contextTaskId,
      conversationId
    });

    return { messageId, conversationId };
  }

  /**
   * Respond to a request or message
   */
  respond({
    fromAgent,
    toAgent,
    content,
    responseToMessageId = null,
    contextTaskId = null
  }) {
    // Find original conversation if responding to a message
    let conversationId = null;
    if (responseToMessageId) {
      const originalMsg = this.messages.find(m => m.id === responseToMessageId);
      if (originalMsg && originalMsg.conversationId) {
        conversationId = originalMsg.conversationId;
      }
    }

    // If no conversation yet, create one
    if (!conversationId) {
      conversationId = this.getOrCreateConversation(
        [fromAgent, toAgent],
        'direct',
        contextTaskId
      );
    }

    const messageId = this.sendMessage({
      fromAgent,
      toAgent,
      content: `[RESPONSE]\n${content}`,
      type: MESSAGE_TYPES.RESPONSE,
      contextTaskId,
      conversationId
    });

    return { messageId, conversationId };
  }

  /**
   * Broadcast to a channel
   */
  broadcast({
    fromAgent,
    channel,
    content,
    contextTaskId = null
  }) {
    let conversationId = this.getChannelConversation(channel);
    
    if (!conversationId) {
      conversationId = this.getOrCreateConversation(
        [`channel:${channel}`],
        'group',
        null,
        `Channel: ${channel}`
      );
    }

    const messageId = this.sendMessage({
      fromAgent,
      channel,
      content: `[${channel.toUpperCase()}]\n${content}`,
      type: MESSAGE_TYPES.CHANNEL,
      contextTaskId,
      conversationId
    });

    return { messageId, conversationId };
  }

  /**
   * Notify others about a blocked task
   */
  notifyBlocker({
    fromAgent,
    taskId,
    blockerReason,
    suggestedHelpers = []   // Optional: specific agents who might help
  }) {
    const notificationContent = `
BLOCKED TASK NOTIFICATION
------------------------
Task ID: ${taskId}
Agent: ${fromAgent}
Blocker: ${blockerReason}
`;

    // If specific helpers suggested, send to them; otherwise broadcast
    if (suggestedHelpers.length > 0) {
      for (const helper of suggestedHelpers) {
        this.sendMessage({
          fromAgent,
          toAgent: helper,
          content: `${notificationContent}\n\nCould you help unblock this?`
        });
      }
    } else {
      // Broadcast to all working agents
      const workingAgents = this.getAgentsByStatus(AGENT_STATUS.WORKING);
      for (const agent of workingAgents) {
        if (agent !== fromAgent) {
          this.sendMessage({
            fromAgent,
            toAgent: agent,
            content: notificationContent
          });
        }
      }
    }
  }

  /**
   * Get unread messages for an agent
   */
  getUnreadMessages(agentName) {
    return this.messages.filter(msg => {
      // Direct messages to this agent
      const isDirect = msg.toAgent === agentName && !msg.readBy.includes(agentName);
      // Channel messages (agent would be subscribed if they joined)
      const isChannel = !!msg.channel;
      
      return isDirect || isChannel;
    });
  }

  /**
   * Mark message as read
   */
  markMessageRead(agentName, messageId) {
    const msg = this.messages.find(m => m.id === messageId);
    if (msg && !msg.readBy.includes(agentName)) {
      msg.readBy.push(agentName);
      this.saveMessages();
      return true;
    }
    return false;
  }

  /**
   * Get conversation by ID
   */
  getConversation(conversationId) {
    return this.conversations[conversationId] || null;
  }

  /**
   * Get all conversations for an agent
   */
  getAgentConversations(agentName) {
    return Object.entries(this.conversations)
      .filter(([_, conv]) => conv.participants.includes(agentName))
      .map(([id, conv]) => ({ id, ...conv }));
  }

  /**
   * Get messages for a conversation
   */
  getConversationMessages(conversationId) {
    const conv = this.conversations[conversationId];
    if (!conv) return [];
    
    return this.messages
      .filter(m => m.conversationId === conversationId)
      .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  }

  /**
   * Get or create a conversation between agents
   */
  getOrCreateConversation(participants, type = 'direct', contextTaskId = null, title = null) {
    const sortedParticipants = [...participants].sort();
    const participantKey = sortedParticipants.join(':');
    
    // Try to find existing conversation with same participants
    for (const [id, conv] of Object.entries(this.conversations)) {
      if (conv.type === type) {
        const existingSorted = [...conv.participants].sort();
        if (JSON.stringify(existingSorted) === JSON.stringify(sortedParticipants)) {
          // Found matching conversation
          conv.updatedAt = new Date().toISOString();
          this.saveConversations();
          return id;
        }
      }
    }
    
    // Create new conversation
    const newConversation = new Conversation({
      participants,
      type,
      contextTaskId,
      title
    });
    
    this.conversations[newConversation.id] = newConversation.toJSON();
    console.log(`[Communication] Created conversation: ${newConversation.id}`);
    this.saveConversations();
    
    return newConversation.id;
  }

  /**
   * Get or create channel conversation
   */
  getChannelConversation(channelName) {
    const channelKey = `channel:${channelName}`;
    
    for (const [id, conv] of Object.entries(this.conversations)) {
      if (conv.participants.includes(channelKey)) {
        return id;
      }
    }
    return null;
  }

  /**
   * Get system-wide summary
   */
  getSystemSummary() {
    return {
      agents: this.getAgentSummary(),
      totalMessages: this.messages.length,
      activeConversations: Object.keys(this.conversations).length,
      blockedAgents: this.getAgentsByStatus(AGENT_STATUS.BLOCKED),
      workingAgents: this.getAgentsByStatus(AGENT_STATUS.WORKING)
    };
  }

  /**
   * Save agents to disk
   */
  saveAgents() {
    fs.writeFileSync(this.agentsFile, JSON.stringify(this.agents, null, 2), 'utf8');
  }

  /**
   * Save messages to disk
   */
  saveMessages() {
    fs.writeFileSync(this.messagesFile, JSON.stringify(this.messages, null, 2), 'utf8');
  }

  /**
   * Save conversations to disk
   */
  saveConversations() {
    fs.writeFileSync(this.conversationsFile, JSON.stringify(this.conversations, null, 2), 'utf8');
  }
}

export default AgentCommunication;
