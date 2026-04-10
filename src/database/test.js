// Test script for database module
require('dotenv').config();

// Check dependencies before importing
try {
    require.resolve('better-sqlite3');
} catch (e) {
    console.error('\x1b[31m%s\x1b[0m', 'ERROR: better-sqlite3 is not installed. Run: npm install better-sqlite3 uuid dotenv');
    process.exit(1);
}

try {
    require.resolve('uuid');
} catch (e) {
    console.error('\x1b[31m%s\x1b[0m', 'ERROR: uuid is not installed. Run: npm install better-sqlite3 uuid dotenv');
    process.exit(1);
}

const db = require('./database');

console.log('\n=== DATABASE MODULE TEST ===\n');

try {
    // Get database connection (initializes schema)
    const conn = db.getDb();
    console.log('✓ Database connected');

    // Test User CRUD
    console.log('\n--- Testing User ---');
    
    // Create user
    const newUser = db.User.create({
        username: 'testuser',
        email: 'test@example.com',
        passwordHash: '$2b$10$fakehash',
        displayName: 'Test User',
        avatarUrl: 'https://example.com/avatar.png'
    });
    console.log('✓ Created user:', newUser.id);

    // Find user
    const foundUser = db.User.findById(newUser.id);
    console.log('✓ Found user:', foundUser.username);

    // Update user
    db.User.update(newUser.id, { displayName: 'Updated User' });
    const updatedUser = db.User.findById(newUser.id);
    console.log('✓ Updated user display name:', updatedUser.display_name);

    // Test Agent CRUD
    console.log('\n--- Testing Agent ---');
    
    const newAgent = db.Agent.create({
        name: 'Test Agent',
        description: 'A test agent for development',
        config: { model: 'gpt-4', temperature: 0.7 }
    });
    console.log('✓ Created agent:', newAgent.id);

    const foundAgent = db.Agent.findById(newAgent.id);
    console.log('✓ Found agent with config:', JSON.stringify(foundAgent.config));

    // Test Session CRUD
    console.log('\n--- Testing Session ---');
    
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(); // 24 hours from now
    const session = db.Session.create({
        userId: newUser.id,
        expiresAt,
        ipAddress: '192.168.1.1',
        userAgent: 'Mozilla/5.0 Test Browser'
    });
    console.log('✓ Created session with token:', session.token.substring(0, 20) + '...');

    const foundSession = db.Session.findByToken(session.token);
    console.log('✓ Found session by token for user:', foundSession.user_id);

    // Test Conversation CRUD
    console.log('\n--- Testing Conversation ---');
    
    const conversation = db.Conversation.create({
        userId: newUser.id,
        agentId: newAgent.id,
        title: 'Test Conversation',
        metadata: { source: 'test' }
    });
    console.log('✓ Created conversation:', conversation.id);

    const foundConv = db.Conversation.findById(conversation.id);
    console.log('✓ Found conversation with messages:', db.Message.countByConversation(foundConv.id));

    // Test Message CRUD
    console.log('\n--- Testing Messages ---');
    
    // Add user message
    const userMsg = db.Message.create({
        conversationId: conversation.id,
        role: 'user',
        content: 'Hello, agent!',
        metadata: { wordCount: 2 }
    });
    console.log('✓ Created user message:', userMsg.id);

    // Add assistant response
    const assistMsg = db.Message.create({
        conversationId: conversation.id,
        role: 'assistant',
        content: 'Hello! How can I help you today?',
        metadata: { wordCount: 7 }
    });
    console.log('✓ Created assistant message:', assistMsg.id);

    // Retrieve messages
    const messages = db.Message.findByConversation(conversation.id);
    console.log('✓ Retrieved', messages.length, 'messages from conversation');
    console.log('  - Message 1:', messages[0].role, ':', messages[0].content);
    console.log('  - Message 2:', messages[1].role, ':', messages[1].content);

    // Test list operations with pagination
    console.log('\n--- Testing List Operations ---');
    
    const users = db.User.list(10, 0);
    console.log('✓ Listed', users.length, 'users');

    const agents = db.Agent.list(10, 0);
    console.log('✓ Listed', agents.length, 'agents');

    const convs = db.Conversation.findByUserId(newUser.id, 10, 0);
    console.log('✓ Listed', convs.length, 'conversations for user');

    // Cleanup test data
    console.log('\n--- Cleaning Up ---');
    
    db.Session.delete(session.id);
    console.log('✓ Deleted session');

    db.Message.delete(userMsg.id);
    db.Message.delete(assistMsg.id);
    console.log('✓ Deleted messages');

    db.Conversation.delete(conversation.id);
    console.log('✓ Deleted conversation');

    db.Agent.delete(newAgent.id);
    console.log('✓ Deleted agent');

    db.User.delete(newUser.id);
    console.log('✓ Deleted user');

    // Verify cleanup
    const remainingUsers = db.User.findById(newUser.id);
    if (!remainingUsers) {
        console.log('\x1b[32m%s\x1b[0m', '\n=== ALL TESTS PASSED ===\n');
    } else {
        console.log('\x1b[31m%s\x1b[0m', '\n=== SOME DATA REMAINED AFTER CLEANUP ===\n');
    }

} catch (error) {
    console.error('\x1b[31m%s\x1b[0m', '\n=== TEST FAILED ===');
    console.error(error);
    process.exit(1);
}
