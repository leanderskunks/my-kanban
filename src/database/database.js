// Database Module - SQLite with better-sqlite3 for synchronous API
const Database = require('better-sqlite3');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { schema } = require('./schema');

// Initialize database connection
let db = null;

function getDb() {
    if (!db) {
        const dbPath = path.join(__dirname, '..', '..', 'data', 'chat.db');
        console.log(`Opening database at: ${dbPath}`);
        
        // Ensure data directory exists
        const fs = require('fs');
        const dir = path.dirname(dbPath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        
        db = new Database(dbPath);
        db.pragma('journal_mode = WAL'); // Write-Ahead Logging for better concurrency
        initializeSchema();
    }
    return db;
}

function initializeSchema() {
    console.log('Initializing database schema...');
    db.exec(schema);
    console.log('Database schema initialized.');
}

// ============ USER CRUD ============

const User = {
    create(userData) {
        const stmt = db.prepare(`
            INSERT INTO users (id, username, email, password_hash, display_name, avatar_url)
            VALUES (?, ?, ?, ?, ?, ?)
        `);
        
        const id = uuidv4();
        stmt.run(id, userData.username, userData.email, userData.passwordHash, userData.displayName || null, userData.avatarUrl || null);
        return { id };
    },

    findById(id) {
        const stmt = db.prepare('SELECT * FROM users WHERE id = ?');
        return stmt.get(id);
    },

    findByEmail(email) {
        const stmt = db.prepare('SELECT * FROM users WHERE email = ?');
        return stmt.get(email);
    },

    findByUsername(username) {
        const stmt = db.prepare('SELECT * FROM users WHERE username = ?');
        return stmt.get(username);
    },

    update(id, updates) {
        const fields = [];
        const values = [];
        
        if (updates.username !== undefined) { fields.push('username = ?'); values.push(updates.username); }
        if (updates.email !== undefined) { fields.push('email = ?'); values.push(updates.email); }
        if (updates.displayName !== undefined) { fields.push('display_name = ?'); values.push(updates.displayName); }
        if (updates.avatarUrl !== undefined) { fields.push('avatar_url = ?'); values.push(updates.avatarUrl); }
        
        if (fields.length > 0) {
            fields.push('updated_at = CURRENT_TIMESTAMP');
            values.push(id);
            
            const stmt = db.prepare(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`);
            stmt.run(...values);
        }
    },

    delete(id) {
        const stmt = db.prepare('DELETE FROM users WHERE id = ?');
        return stmt.run(id).changes;
    },

    list(limit = 50, offset = 0) {
        const stmt = db.prepare('SELECT id, username, email, display_name, avatar_url, created_at FROM users LIMIT ? OFFSET ?');
        return stmt.all(limit, offset);
    }
};

// ============ AGENT CRUD ============

const Agent = {
    create(agentData) {
        const stmt = db.prepare(`
            INSERT INTO agents (id, name, description, config)
            VALUES (?, ?, ?, ?)
        `);
        
        const id = uuidv4();
        stmt.run(id, agentData.name, agentData.description || null, JSON.stringify(agentData.config || {}));
        return { id };
    },

    findById(id) {
        const stmt = db.prepare('SELECT * FROM agents WHERE id = ?');
        const result = stmt.get(id);
        if (result) {
            result.config = JSON.parse(result.config || '{}');
        }
        return result;
    },

    update(id, updates) {
        const fields = [];
        const values = [];
        
        if (updates.name !== undefined) { fields.push('name = ?'); values.push(updates.name); }
        if (updates.description !== undefined) { fields.push('description = ?'); values.push(updates.description); }
        if (updates.config !== undefined) { fields.push('config = ?'); values.push(JSON.stringify(updates.config)); }
        if (updates.isActive !== undefined) { fields.push('is_active = ?'); values.push(updates.isActive ? 1 : 0); }
        
        if (fields.length > 0) {
            fields.push('updated_at = CURRENT_TIMESTAMP');
            values.push(id);
            
            const stmt = db.prepare(`UPDATE agents SET ${fields.join(', ')} WHERE id = ?`);
            stmt.run(...values);
        }
    },

    delete(id) {
        const stmt = db.prepare('DELETE FROM agents WHERE id = ?');
        return stmt.run(id).changes;
    },

    list(limit = 50, offset = 0) {
        const stmt = db.prepare('SELECT * FROM agents WHERE is_active = 1 LIMIT ? OFFSET ?');
        return stmt.all(limit, offset).map(a => ({ ...a, config: JSON.parse(a.config || '{}') }));
    }
};

// ============ SESSION CRUD ============

const Session = {
    create(sessionData) {
        const id = uuidv4();
        const token = `${id}.${require('crypto').randomBytes(32).toString('hex')}`;
        
        const stmt = db.prepare(`
            INSERT INTO sessions (id, user_id, token, expires_at, ip_address, user_agent)
            VALUES (?, ?, ?, ?, ?, ?)
        `);
        
        stmt.run(id, sessionData.userId, token, sessionData.expiresAt, sessionData.ipAddress || null, sessionData.userAgent || null);
        return { id, token };
    },

    findById(id) {
        const stmt = db.prepare('SELECT * FROM sessions WHERE id = ?');
        return stmt.get(id);
    },

    findByToken(token) {
        const stmt = db.prepare('SELECT * FROM sessions WHERE token = ? AND expires_at > CURRENT_TIMESTAMP');
        return stmt.get(token);
    },

    delete(id) {
        const stmt = db.prepare('DELETE FROM sessions WHERE id = ?');
        return stmt.run(id).changes;
    },

    deleteUserSessions(userId) {
        const stmt = db.prepare('DELETE FROM sessions WHERE user_id = ?');
        return stmt.run(userId).changes;
    }
};

// ============ CONVERSATION CRUD ============

const Conversation = {
    create(conversationData) {
        const id = uuidv4();
        
        const stmt = db.prepare(`
            INSERT INTO conversations (id, user_id, agent_id, title, metadata)
            VALUES (?, ?, ?, ?, ?)
        `);
        
        stmt.run(id, conversationData.userId, conversationData.agentId || null, conversationData.title || 'New Conversation', JSON.stringify(conversationData.metadata || {}));
        return { id };
    },

    findById(id) {
        const stmt = db.prepare('SELECT * FROM conversations WHERE id = ?');
        const result = stmt.get(id);
        if (result) {
            result.metadata = JSON.parse(result.metadata || '{}');
        }
        return result;
    },

    findByUserId(userId, limit = 20, offset = 0) {
        const stmt = db.prepare(`
            SELECT c.*, COUNT(m.id) as message_count
            FROM conversations c
            LEFT JOIN messages m ON c.id = m.conversation_id
            WHERE c.user_id = ?
            GROUP BY c.id
            ORDER BY c.updated_at DESC
            LIMIT ? OFFSET ?
        `);
        return stmt.all(userId, limit, offset).map(c => ({ ...c, metadata: JSON.parse(c.metadata || '{}') }));
    },

    update(id, updates) {
        const fields = [];
        const values = [];
        
        if (updates.title !== undefined) { fields.push('title = ?'); values.push(updates.title); }
        if (updates.metadata !== undefined) { fields.push('metadata = ?'); values.push(JSON.stringify(updates.metadata)); }
        
        if (fields.length > 0) {
            fields.push('updated_at = CURRENT_TIMESTAMP');
            values.push(id);
            
            const stmt = db.prepare(`UPDATE conversations SET ${fields.join(', ')} WHERE id = ?`);
            stmt.run(...values);
        }
    },

    delete(id) {
        const stmt = db.prepare('DELETE FROM conversations WHERE id = ?');
        return stmt.run(id).changes;
    }
};

// ============ MESSAGE CRUD ============

const Message = {
    create(messageData) {
        const id = uuidv4();
        
        const stmt = db.prepare(`
            INSERT INTO messages (id, conversation_id, role, content, metadata)
            VALUES (?, ?, ?, ?, ?)
        `);
        
        stmt.run(id, messageData.conversationId, messageData.role, messageData.content, JSON.stringify(messageData.metadata || {}));
        return { id };
    },

    findById(id) {
        const stmt = db.prepare('SELECT * FROM messages WHERE id = ?');
        const result = stmt.get(id);
        if (result) {
            result.metadata = JSON.parse(result.metadata || '{}');
        }
        return result;
    },

    findByConversation(conversationId, limit = 100, offset = 0) {
        const stmt = db.prepare(`
            SELECT * FROM messages 
            WHERE conversation_id = ?
            ORDER BY created_at ASC
            LIMIT ? OFFSET ?
        `);
        return stmt.all(conversationId, limit, offset).map(m => ({ ...m, metadata: JSON.parse(m.metadata || '{}') }));
    },

    update(id, updates) {
        const fields = [];
        const values = [];
        
        if (updates.content !== undefined) { fields.push('content = ?'); values.push(updates.content); }
        if (updates.metadata !== undefined) { fields.push('metadata = ?'); values.push(JSON.stringify(updates.metadata)); }
        
        if (fields.length > 0) {
            values.push(id);
            const stmt = db.prepare(`UPDATE messages SET ${fields.join(', ')} WHERE id = ?`);
            stmt.run(...values);
        }
    },

    delete(id) {
        const stmt = db.prepare('DELETE FROM messages WHERE id = ?');
        return stmt.run(id).changes;
    },

    countByConversation(conversationId) {
        const stmt = db.prepare('SELECT COUNT(*) as count FROM messages WHERE conversation_id = ?');
        return stmt.get(conversationId).count;
    }
};

// Export database functions
module.exports = {
    getDb,
    User,
    Agent,
    Session,
    Conversation,
    Message
};
