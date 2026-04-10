// Test script for communication layer
import AgentCommunication, { AGENT_STATUS } from './agent-communication.js';

const comm = new AgentCommunication();

// Register agents
comm.registerAgent('Dev', 'Developer');
comm.registerAgent('QA', 'Quality Assurance');

console.log('\n=== Testing Communication Layer ===\n');

// Send a direct message
const msgId = comm.sendMessage({
  fromAgent: 'Dev',
  toAgent: 'QA',
  content: 'Hey, I just finished implementing the user auth feature. Ready for testing!'
});
console.log('Message sent:', msgId);

// Request help
const { messageId, conversationId } = comm.requestHelp({
  fromAgent: 'Dev',
  toAgent: 'QA',
  content: 'Can you help me write test cases for the login flow?',
  contextTaskId: 'task-123'
});
console.log('\nHelp requested:', conversationId);

// Respond
const resp = comm.respond({
  fromAgent: 'QA',
  toAgent: 'Dev',
  content: "Sure! I can help with that. What's the expected behavior?",
  responseToMessageId: messageId
});
console.log('Response sent:', resp.conversationId);

// Get unread messages for QA
const unread = comm.getUnreadMessages('QA');
console.log('\n=== Unread messages for QA ===');
unread.forEach(m => {
  console.log(`[${m.fromAgent}]: ${m.content.substring(0, 50)}...`);
});

// Get conversation
const conv = comm.getConversation(conversationId);
console.log('\n=== Conversation Details ===');
console.log('Participants:', conv.participants);
console.log('Title:', conv.title);

// Get conversation messages
const msgs = comm.getConversationMessages(conversationId);
console.log('\n=== Conversation Messages ===');
msgs.forEach(m => {
  console.log(`[${m.fromAgent}]: ${m.content.substring(0, 40)}...`);
});

console.log('\n✅ Communication layer test passed!\n');
