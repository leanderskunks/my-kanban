/**
 * Chat Routes
 * - Create, retrieve, update chat messages
 * - Manage chat rooms/sessions
 * - Real-time updates via WebSocket
 */

import express from 'express';
import { v4 as uuidv4 } from 'uuid';

const router = express.Router();
import { authMiddleware } from './auth.js';
import { broadcastToUsers, broadcastToChat } from '../server.js';

// Apply auth middleware to all chat routes
router.use(authMiddleware);

// POST /api/chat/rooms - Create a new chat room (1-on-1 or group)
router.post('/rooms', async (req, res) => {
  try {
    const { type = 'direct', participantId, name, description } = req.body;
    
    // Validate
    if (type === 'direct' && !participantId) {
      return res.status(400).json({ error: 'participantId required for direct chat' });
    }
    if (type === 'group' && !name) {
      return res.status(400).json({ error: 'name required for group chat' });
    }

    const chatHistory = req.app.get('chatHistory');
    const chatId = uuidv4();
    
    const chatRoom = {
      id: chatId,
      type,
      participants: type === 'direct' ? [req.user.userId, participantId] : [],
      name: type === 'group' ? name : null,
      description: description || '',
      createdAt: new Date().toISOString(),
      createdBy: req.user.userId
    };

    chatHistory.set(chatId, {
      room: chatRoom,
      messages: []
    });

    console.log(`New chat created: ${chatId} (${type})`);

    // Notify participants
    const notification = {
      type: 'chat_created',
      chat: chatRoom
    };

    if (type === 'direct') {
      broadcastToUsers(participantId, notification);
    }

    res.status(201).json({
      message: 'Chat created successfully',
      chat: chatRoom,
      history: []
    });
  } catch (error) {
    console.error('Create room error:', error);
    res.status(500).json({ error: 'Failed to create chat' });
  }
});

// GET /api/chat/rooms - Get all rooms for current user
router.get('/rooms', async (req, res) => {
  try {
    const chatHistory = req.app.get('chatHistory');
    const userId = req.user.userId;
    
    const userRooms = [];
    
    for (const [chatId, data] of chatHistory) {
      if (!data.room) continue;
      
      // Include room if user is a participant
      if (data.room.participants.includes(userId)) {
        // Get last message
        const lastMessage = data.messages.length > 0 
          ? data.messages[data.messages.length - 1] 
          : null;
        
        // Count unread messages (messages from others after user's last read)
        let unreadCount = 0;
        if (data.lastReadAt && data.lastReadAt < Date.now()) {
          unreadCount = data.messages.filter(m => 
            m.timestamp > data.lastReadAt && !m.readBy?.includes(userId)
          ).length;
        }

        userRooms.push({
          ...data.room,
          lastMessage,
          lastMessageTime: lastMessage ? lastMessage.timestamp : null,
          unreadCount
        });
      }
    }

    // Sort by last message time descending
    userRooms.sort((a, b) => {
      const timeA = a.lastMessageTime || 0;
      const timeB = b.lastMessageTime || 0;
      return timeB - timeA;
    });

    res.json(userRooms);
  } catch (error) {
    console.error('Get rooms error:', error);
    res.status(500).json({ error: 'Failed to get chat rooms' });
  }
});

// GET /api/chat/rooms/:chatId - Get specific room details
router.get('/rooms/:chatId', async (req, res) => {
  try {
    const { chatId } = req.params;
    const userId = req.user.userId;
    const chatHistory = req.app.get('chatHistory');
    
    const data = chatHistory.get(chatId);
    
    if (!data || !data.room) {
      return res.status(404).json({ error: 'Chat not found' });
    }

    // Check if user is participant
    if (!data.room.participants.includes(userId)) {
      return res.status(403).json({ error: 'Not authorized to access this chat' });
    }

    const { lastMessage, lastMessageTime, unreadCount } = data;
    
    res.json({
      ...data.room,
      lastMessage,
      lastMessageTime,
      unreadCount
    });
  } catch (error) {
    console.error('Get room error:', error);
    res.status(500).json({ error: 'Failed to get chat' });
  }
});

// DELETE /api/chat/rooms/:chatId - Delete a group chat room
router.delete('/rooms/:chatId', async (req, res) => {
  try {
    const { chatId } = req.params;
    const userId = req.user.userId;
    const chatHistory = req.app.get('chatHistory');
    
    const data = chatHistory.get(chatId);
    
    if (!data || !data.room) {
      return res.status(404).json({ error: 'Chat not found' });
    }

    // Only creator can delete group chats
    if (data.room.type !== 'group') {
      return res.status(400).json({ error: 'Cannot delete direct messages' });
    }

    if (data.room.createdBy !== userId) {
      return res.status(403).json({ error: 'Only the creator can delete this chat' });
    }

    chatHistory.delete(chatId);
    console.log(`Chat deleted: ${chatId}`);

    // Notify participants
    broadcastToUsers(data.room.participants, {
      type: 'chat_deleted',
      chatId,
      message: 'This chat has been deleted'
    });

    res.json({ message: 'Chat deleted successfully' });
  } catch (error) {
    console.error('Delete room error:', error);
    res.status(500).json({ error: 'Failed to delete chat' });
  }
});

// POST /api/chat/rooms/:chatId/messages - Send a message
router.post('/rooms/:chatId/messages', async (req, res) => {
  try {
    const { chatId } = req.params;
    const { content, type = 'text' } = req.body;
    
    if (!content || typeof content === 'object') {
      return res.status(400).json({ error: 'Content is required (string or object)' });
    }

    const chatHistory = req.app.get('chatHistory');
    const data = chatHistory.get(chatId);
    
    if (!data || !data.room) {
      return res.status(404).json({ error: 'Chat not found' });
    }

    // Check if user is participant
    if (!data.room.participants.includes(req.user.userId)) {
      return res.status(403).json({ error: 'Not authorized to send messages in this chat' });
    }

    // Create message
    const messageId = uuidv4();
    const message = {
      id: messageId,
      chatId,
      senderId: req.user.userId,
      senderUsername: req.user.username,
      content,
      type,
      timestamp: Date.now(),
      readBy: [req.user.userId], // Sender has read their own message
      deleted: false
    };

    data.messages.push(message);
    data.lastMessage = { ...message, senderId: req.user.userId, senderUsername: req.user.username };
    
    chatHistory.set(chatId, data);

    // Update last read time for this user
    if (!data.lastReadTimes) {
      data.lastReadTimes = {};
    }
    data.lastReadTimes[req.user.userId] = Date.now();

    console.log(`Message sent in chat ${chatId} by ${req.user.username}`);

    // Broadcast to other participants via WebSocket
    broadcastToChat(chatId, {
      type: 'new_message',
      message,
      chatId
    }, req.user.userId);

    res.status(201).json({
      message: 'Message sent successfully',
      data: message
    });
  } catch (error) {
    console.error('Send message error:', error);
    res.status(500).json({ error: 'Failed to send message' });
  }
});

// GET /api/chat/rooms/:chatId/messages - Get chat history
router.get('/rooms/:chatId/messages', async (req, res) => {
  try {
    const { chatId } = req.params;
    const { limit = 50, before, after } = req.query;
    
    const userId = req.user.userId;
    const chatHistory = req.app.get('chatHistory');
    const data = chatHistory.get(chatId);
    
    if (!data || !data.room) {
      return res.status(404).json({ error: 'Chat not found' });
    }

    // Check authorization
    if (!data.room.participants.includes(userId)) {
      return res.status(403).json({ error: 'Not authorized to read this chat' });
    }

    let messages = data.messages.filter(m => !m.deleted);

    // Filter by timestamp if provided
    if (before) {
      messages = messages.filter(m => m.timestamp < parseInt(before));
    }
    if (after) {
      messages = messages.filter(m => m.timestamp > parseInt(after));
    }

    // Apply limit
    const limitedMessages = messages.slice(-Math.min(parseInt(limit), 100));

    // Update last read time
    if (!data.lastReadTimes) data.lastReadTimes = {};
    data.lastReadTimes[userId] = Date.now();

    res.json({
      messages: limitedMessages,
      hasMore: messages.length > limitedMessages.length,
      total: messages.length
    });
  } catch (error) {
    console.error('Get messages error:', error);
    res.status(500).json({ error: 'Failed to get chat history' });
  }
});

// PUT /api/chat/rooms/:chatId/messages/:messageId - Edit a message
router.put('/rooms/:chatId/messages/:messageId', async (req, res) => {
  try {
    const { chatId, messageId } = req.params;
    const { content } = req.body;
    
    if (!content) {
      return res.status(400).json({ error: 'Content is required' });
    }

    const userId = req.user.userId;
    const chatHistory = req.app.get('chatHistory');
    const data = chatHistory.get(chatId);
    
    if (!data || !data.room) {
      return res.status(404).json({ error: 'Chat not found' });
    }

    // Find message
    const messageIndex = data.messages.findIndex(m => m.id === messageId);
    
    if (messageIndex === -1) {
      return res.status(404).json({ error: 'Message not found' });
    }

    const message = data.messages[messageIndex];

    // Only message sender can edit
    if (message.senderId !== userId) {
      return res.status(403).json({ error: 'Not authorized to edit this message' });
    }

    // Update content and add edited timestamp
    message.content = content;
    message.editedAt = Date.now();
    
    data.messages[messageIndex] = message;

    console.log(`Message ${messageId} edited by ${userId}`);

    // Broadcast update
    broadcastToChat(chatId, {
      type: 'message_edited',
      messageId,
      content,
      chatId
    });

    res.json({ message: 'Message updated successfully', data: message });
  } catch (error) {
    console.error('Edit message error:', error);
    res.status(500).json({ error: 'Failed to edit message' });
  }
});

// DELETE /api/chat/rooms/:chatId/messages/:messageId - Delete a message
router.delete('/rooms/:chatId/messages/:messageId', async (req, res) => {
  try {
    const { chatId, messageId } = req.params;
    
    const userId = req.user.userId;
    const chatHistory = req.app.get('chatHistory');
    const data = chatHistory.get(chatId);
    
    if (!data || !data.room) {
      return res.status(404).json({ error: 'Chat not found' });
    }

    // Find message
    const messageIndex = data.messages.findIndex(m => m.id === messageId);
    
    if (messageIndex === -1) {
      return res.status(404).json({ error: 'Message not found' });
    }

    const message = data.messages[messageIndex];

    // Only message sender can delete their own messages
    if (message.senderId !== userId) {
      return res.status(403).json({ error: 'Not authorized to delete this message' });
    }

    // Soft delete
    data.messages[messageIndex].deleted = true;
    
    console.log(`Message ${messageId} deleted by ${userId}`);

    // Broadcast deletion
    broadcastToChat(chatId, {
      type: 'message_deleted',
      messageId,
      chatId
    });

    res.json({ message: 'Message deleted successfully' });
  } catch (error) {
    console.error('Delete message error:', error);
    res.status(500).json({ error: 'Failed to delete message' });
  }
});

// POST /api/chat/rooms/:chatId/read - Mark messages as read
router.post('/rooms/:chatId/read', async (req, res) => {
  try {
    const { chatId } = req.params;
    const userId = req.user.userId;
    const chatHistory = req.app.get('chatHistory');
    const data = chatHistory.get(chatId);
    
    if (!data || !data.room) {
      return res.status(404).json({ error: 'Chat not found' });
    }

    // Update last read time for this user
    if (!data.lastReadTimes) data.lastReadTimes = {};
    const oldLastReadTime = data.lastReadTimes[userId] || 0;
    data.lastReadTimes[userId] = Date.now();

    console.log(`Chat ${chatId} marked as read by ${userId}`);

    res.json({ message: 'Messages marked as read' });
  } catch (error) {
    console.error('Mark read error:', error);
    res.status(500).json({ error: 'Failed to mark messages as read' });
  }
});

export default router;
