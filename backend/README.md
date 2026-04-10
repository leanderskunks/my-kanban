# Chat Backend Server

Backend server for the chat application with RESTful API, WebSocket support, authentication, and session management.

## Features

### Authentication & Authorization
- User registration and login
- JWT-based authentication
- Password hashing with bcrypt
- Token refresh mechanism

### Real-time Communication
- WebSocket server for real-time updates
- Automatic reconnection handling
- Presence tracking (online/offline status)
- Message delivery confirmation

### Chat Functionality
- Direct messages (1-on-1)
- Group chats
- Message history with pagination
- Edit and delete messages
- Read receipts
- Unread message counting

### Session Management
- Multi-device support
- Active session tracking
- Session termination
- Device fingerprinting

## API Endpoints

### Authentication (`/api/auth`)
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/register` | Register a new user |
| POST | `/login` | Login and get JWT token |
| POST | `/refresh` | Refresh access token |
| GET | `/me` | Get current user info |
| PUT | `/me` | Update current user info |
| DELETE | `/me` | Delete account |

### Chat (`/api/chat`)
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/rooms` | Create a new chat room |
| GET | `/rooms` | Get all chat rooms for user |
| GET | `/rooms/:chatId` | Get specific room details |
| DELETE | `/rooms/:chatId` | Delete group chat |
| POST | `/rooms/:chatId/messages` | Send a message |
| GET | `/rooms/:chatId/messages` | Get chat history |
| PUT | `/rooms/:chatId/messages/:msgId` | Edit a message |
| DELETE | `/rooms/:chatId/messages/:msgId` | Delete a message |
| POST | `/rooms/:chatId/read` | Mark messages as read |

### Sessions (`/api/sessions`)
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/` | Get all active sessions |
| DELETE | `/:sessionId` | Terminate specific session |
| DELETE | `/other` | Terminate all other sessions |
| DELETE | `/all` | Terminate all sessions |

### Health Check (`/health`)
- GET - Server health status

## WebSocket Protocol

### Connection
```javascript
const ws = new WebSocket('ws://localhost:3001/ws');
```

### Authenticate
```javascript
ws.send(JSON.stringify({ type: 'auth', token: 'JWT_TOKEN' }));
```

### Subscribe to Chat
```javascript
ws.send(JSON.stringify({ type: 'subscribe', chatId: '...' }));
```

### Events Received
- `connected` - Initial connection confirmation
- `auth_success` - Authentication successful
- `new_message` - New message in a chat
- `message_edited` - Message was edited
- `message_deleted` - Message was deleted
- `chat_created` - A new chat was created
- `subscribed` - Successfully subscribed to chat

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| PORT | 3001 | Server port |
| JWT_SECRET | (dev) | Secret for JWT signing |
| TOKEN_EXPIRY | 24h | Token expiration time |

## Quick Start

```bash
# Install dependencies
npm install

# Run in development mode
npm run dev

# Run in production mode
npm start
```

Server will start on `http://localhost:3001`

## Testing with cURL

### Register a user
```bash
curl -X POST http://localhost:3001/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"username":"testuser","email":"test@example.com","password":"password123"}'
```

### Login
```bash
curl -X POST http://localhost:3001/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"usernameOrEmail":"testuser","password":"password123"}'
```

### Send a message (replace TOKEN with actual JWT)
```bash
curl -X POST http://localhost:3001/api/chat/rooms/:chatId/messages \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer TOKEN" \
  -d '{"content":"Hello!"}'
```

## Architecture

```
├── server.js           # Main server, WebSocket setup
├── routes/
│   ├── auth.js        # Authentication endpoints
│   ├── chat.js        # Chat/message endpoints
│   └── sessions.js    # Session management endpoints
└── package.json       # Dependencies and scripts
```

## Security Considerations

1. **Password Hashing**: Uses bcrypt with 10 salt rounds
2. **JWT Tokens**: Signed with configurable secret, default 24h expiry
3. **CORS Enabled**: Configurable for production use
4. **Input Validation**: Basic validation on all endpoints
5. **Rate Limiting**: Should be added in production (not included)
6. **HTTPS**: Required in production environment
