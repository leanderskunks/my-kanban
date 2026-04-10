/**
 * Chat Backend Server
 * - RESTful API for chat operations
 * - WebSocket server for real-time updates
 * - JWT authentication and session management
 */

import express from 'express';
import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { v4 as uuidv4 } from 'uuid';

// Import routes
import authRoutes from './routes/auth.js';
import chatRoutes from './routes/chat.js';
import sessionRoutes from './routes/sessions.js';

// Configuration
const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-in-production';
const TOKEN_EXPIRY = process.env.TOKEN_EXPIRY || '24h';

// Initialize Express app
const app = express();

// Middleware
app.use(cors());
app.use(express.json({ limit: '10mb' })); // Allow larger payloads for chat messages
app.use(express.urlencoded({ extended: true }));

// Add request logging middleware
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
  next();
});

// In-memory data stores (replace with database in production)
const users = new Map(); // userId -> userData
const sessions = new Map(); // sessionId -> sessionData
const chatHistory = new Map(); // chatId -> [messages]

// Expose data stores to routes for simplicity
app.set('users', users);
app.set('sessions', sessions);
app.set('chatHistory', chatHistory);

// Mount routes
app.use('/api/auth', authRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/sessions', sessionRoutes);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    uptime: process.uptime()
  });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error('Error:', err);
  res.status(err.status || 500).json({
    error: err.message || 'Internal server error',
    stack: process.env.NODE_ENV === 'development' ? err.stack : undefined
  });
});

// Create HTTP server
const httpServer = createServer(app);

// Initialize WebSocket server
const wss = new WebSocketServer({ 
  server: httpServer,
  path: '/ws'
});

// Store connected clients by userId
const clientConnections = new Map(); // userId -> Set<WebSocket>

wss.on('connection', (ws, req) => {
  console.log(`[WS] New connection from ${req.socket.remoteAddress}`);
  
  ws.isAuth = false;
  ws.userId = null;

  // Handle incoming messages
  ws.on('message', async (data) => {
    try {
      const message = JSON.parse(data.toString());
      console.log(`[WS] Received: ${JSON.stringify(message).substring(0, 100)}...`);

      switch (message.type) {
        case 'auth':
          // Authenticate WebSocket connection with JWT token
          try {
            const decoded = jwt.verify(message.token, JWT_SECRET);
            ws.isAuth = true;
            ws.userId = decoded.userId;
            
            // Track this connection
            if (!clientConnections.has(ws.userId)) {
              clientConnections.set(ws.userId, new Set());
            }
            clientConnections.get(ws.userId).add(ws);
            
            console.log(`[WS] User ${ws.userId} authenticated`);
            ws.send(JSON.stringify({ type: 'auth_success', userId: ws.userId }));
          } catch (error) {
            console.error('[WS] Auth failed:', error.message);
            ws.send(JSON.stringify({ type: 'auth_error', message: 'Invalid token' }));
            setTimeout(() => ws.close(4001, 'Unauthorized'), 1000);
          }
          break;

        case 'subscribe':
          if (ws.isAuth) {
            console.log(`[WS] User ${ws.userId} subscribed to chat: ${message.chatId}`);
            // Could track chat subscriptions per user here
            ws.send(JSON.stringify({ type: 'subscribed', chatId: message.chatId }));
          }
          break;

        case 'ping':
          ws.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }));
          break;

        default:
          console.log(`[WS] Unknown message type: ${message.type}`);
      }
    } catch (error) {
      console.error('[WS] Message parse error:', error.message);
      ws.send(JSON.stringify({ type: 'error', message: 'Invalid JSON' }));
    }
  });

  // Handle disconnection
  ws.on('close', () => {
    if (ws.userId && clientConnections.has(ws.userId)) {
      const connections = clientConnections.get(ws.userId);
      connections.delete(ws);
      console.log(`[WS] User ${ws.userId} disconnected. Remaining: ${connections.size}`);
    }
  });

  // Handle errors
  ws.on('error', (error) => {
    console.error('[WS] Connection error:', error.message);
  });

  // Send welcome message
  ws.send(JSON.stringify({ 
    type: 'connected', 
    message: 'Connected to Chat WebSocket Server',
    timestamp: new Date().toISOString()
  }));
});

// Helper function to broadcast messages to specific users or all users
export function broadcastToUsers(userIds, data) {
  const message = JSON.stringify(data);
  
  if (userIds === 'all') {
    // Broadcast to everyone
    clientConnections.forEach(connections => {
      connections.forEach(ws => {
        if (ws.readyState === ws.OPEN) {
          ws.send(message);
        }
      });
    });
  } else {
    // Broadcast to specific users
    (Array.isArray(userIds) ? userIds : [userIds]).forEach(userId => {
      if (clientConnections.has(userId)) {
        clientConnections.get(userId).forEach(ws => {
          if (ws.readyState === ws.OPEN) {
            ws.send(message);
          }
        });
      }
    });
  }
}

// Helper function to broadcast to a chat's participants
export function broadcastToChat(chatId, data, excludeUserId = null) {
  const chat = app.get('chatHistory').get(chatId);
  if (!chat || !chat.participants) return;
  
  const userIds = Array.from(new Set(chat.participants)).filter(id => id !== excludeUserId);
  broadcastToUsers(userIds, data);
}

// Start server
httpServer.listen(PORT, () => {
  console.log(`\n🚀 Chat Backend Server running on port ${PORT}`);
  console.log(`   REST API: http://localhost:${PORT}/api`);
  console.log(`   WebSocket: ws://localhost:${PORT}/ws`);
  console.log(`   Health: http://localhost:${PORT}/health\n`);
});

export default app;
