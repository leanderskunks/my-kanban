/**
 * Chat Store Module
 * Handles in-memory chat messages with persistence to chat-history.json
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CHAT_HISTORY_FILE = path.join(__dirname, 'chat-history.json');
const MAX_MESSAGES_IN_MEMORY = 500;
const DEFAULT_AGENTS = ['PMBot', 'DevBot', 'QABot'];
const AGENT_EMOJIS = {
  PMBot: '📋',
  DevBot: '🤖',
  QABot: '🧪'
};

// In-memory message store
let messages = [];

/**
 * Load chat history from file on startup
 */
function loadFromDisk() {
  try {
    if (fs.existsSync(CHAT_HISTORY_FILE)) {
      const data = fs.readFileSync(CHAT_HISTORY_FILE, 'utf-8');
      messages = JSON.parse(data);
      console.log(`[ChatStore] Loaded ${messages.length} messages from history`);
    }
  } catch (err) {
    console.error('[ChatStore] Error loading chat history:', err.message);
    messages = [];
  }
}

/**
 * Save chat history to disk
 */
function saveToDisk() {
  try {
    fs.writeFileSync(CHAT_HISTORY_FILE, JSON.stringify(messages, null, 2), 'utf-8');
  } catch (err) {
    console.error('[ChatStore] Error saving chat history:', err.message);
  }
}

/**
 * Append a new message to the store
 * @param {Object} msg - Message object with agent, message, timestamp
 * @returns {Object} The saved message with id
 */
export function appendMessage(msg) {
  const message = {
    id: Date.now().toString(36) + Math.random().toString(36).substr(2, 9),
    agent: msg.agent,
    emoji: AGENT_EMOJIS[msg.agent] || '🤖',
    message: msg.message,
    projectId: msg.projectId || null,
    timestamp: msg.timestamp || new Date().toISOString()
  };

  messages.push(message);
  
  // Keep only last MAX_MESSAGES in memory
  if (messages.length > MAX_MESSAGES_IN_MEMORY) {
    messages = messages.slice(-MAX_MESSAGES_IN_MEMORY);
  }
  
  saveToDisk();
  return message;
}

/**
 * Get the last N messages
 * @param {number} limit - Number of messages to return (default: 100)
 * @returns {Array} Array of messages, newest first
 */
export function getMessages(limit = 100, projectId = null) {
  const src = projectId
    ? messages.filter(m => !m.projectId || m.projectId === projectId)
    : messages;
  const slice = src.slice(-Math.min(limit, src.length));
  return slice.reverse();
}

/**
 * Get all messages (for debugging)
 * @returns {Array} All messages, oldest first
 */
export function getAllMessages() {
  return [...messages];
}

/**
 * Get agent emoji
 * @param {string} agentName - Name of the agent
 * @returns {string} Emoji for the agent
 */
export function getAgentEmoji(agentName) {
  return AGENT_EMOJIS[agentName] || '🤖';
}

/**
 * Get list of known agents
 * @returns {Array} Array of agent names
 */
export function getAgents() {
  return [...DEFAULT_AGENTS, ...new Set(messages.map(m => m.agent).filter(a => !DEFAULT_AGENTS.includes(a)))];
}

// Load messages on module initialization
loadFromDisk();

// Auto-save every minute as backup
setInterval(saveToDisk, 60000);

export { messages }; // Export for WebSocket access
