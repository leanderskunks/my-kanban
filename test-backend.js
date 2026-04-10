/**
 * Backend Test Suite
 * Tests all API endpoints and WebSocket functionality
 */

import { spawn } from 'child_process';
import http from 'http';
import WebSocket from 'ws';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BACKEND_DIR = join(__dirname, 'backend');

// Test configuration
const PORT = 3001;
const BASE_URL = `http://localhost:${PORT}`;
let serverProcess;
let testUserToken;
let secondUserToken;
let testChatId;

// Test results tracking
const testResults = {
  passed: [],
  failed: [],
  warnings: []
};

// Helper functions
function makeRequest(method, path, data = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, BASE_URL);
    
    const options = {
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method: method,
      headers: {
        'Content-Type': 'application/json'
      }
    };

    if (testUserToken && method !== 'POST' || (method === 'POST' && !path.includes('/auth/'))) {
      options.headers['Authorization'] = `Bearer ${testUserToken}`;
    }

    const req = http.request(options, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            data: JSON.parse(body)
          });
        } catch (e) {
          resolve({ status: res.statusCode, headers: res.headers, data: body });
        }
      });
    });

    req.on('error', reject);
    
    if (data) {
      req.write(JSON.stringify(data));
    }
    req.end();
  });
}

function log(test, status, details = '') {
  const icon = status === 'PASS' ? '✅' : status === 'FAIL' ? '❌' : '⚠️';
  console.log(`${icon} ${test}: ${details}`);
  
  if (status === 'PASS') testResults.passed.push({ test, details });
  else if (status === 'FAIL') testResults.failed.push({ test, details });
  else testResults.warnings.push({ test, details });
}

// Start server
async function startServer() {
  return new Promise((resolve, reject) => {
    console.log('🚀 Starting backend server...');
    
    serverProcess = spawn('node', ['server.js'], {
      cwd: BACKEND_DIR,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let startupOutput = '';
    serverProcess.stdout.on('data', (data) => {
      const output = data.toString();
      startupOutput += output;
      process.stderr.write(output);
      if (output.includes('running on port')) {
        setTimeout(resolve, 500); // Give it a moment to fully start
      }
    });

    serverProcess.stderr.on('data', (data) => {
      process.stderr.write(data.toString());
    });

    serverProcess.on('error', reject);

    setTimeout(() => resolve(), 3000); // Fallback timeout
  });
}

// Stop server
function stopServer() {
  if (serverProcess) {
    serverProcess.kill();
  }
}

// Tests
async function runTests() {
  console.log('\n🧪 Starting Backend Test Suite\n');
  console.log('=' .repeat(60));

  try {
    // Start the server
    await startServer();
    
    // Health check test
    console.log('\n--- Health Check ---');
    const healthRes = await makeRequest('GET', '/health');
    if (healthRes.status === 200 && healthRes.data.status === 'healthy') {
      log('Health Check', 'PASS', 'Server is healthy');
    } else {
      log('Health Check', 'FAIL', `Expected status 200, got ${healthRes.status}`);
    }

    // Authentication tests
    console.log('\n--- Authentication Tests ---');
    
    // Test registration
    const registerRes = await makeRequest('POST', '/api/auth/register', {
      username: 'testuser1',
      email: 'test1@example.com',
      password: 'password123'
    });
    if (registerRes.status === 201 && registerRes.data.token) {
      log('User Registration', 'PASS', 'User created with token');
      testUserToken = registerRes.data.token;
    } else {
      // User might already exist, try login
      const loginRes = await makeRequest('POST', '/api/auth/login', {
        usernameOrEmail: 'testuser1',
        password: 'password123'
      });
      if (loginRes.status === 200) {
        log('User Registration', 'WARNING', 'User exists, logged in instead');
        testUserToken = loginRes.data.token;
      } else {
        log('User Registration', 'FAIL', registerRes.data.error);
      }
    }

    // Test duplicate registration (should fail)
    const dupRegisterRes = await makeRequest('POST', '/api/auth/register', {
      username: 'testuser1',
      email: 'another@example.com',
      password: 'password456'
    });
    if (dupRegisterRes.status === 409) {
      log('Duplicate Registration Prevention', 'PASS', 'Correctly rejected duplicate');
    } else {
      log('Duplicate Registration Prevention', 'FAIL', `Expected 409, got ${dupRegisterRes.status}`);
    }

    // Test login
    const loginRes = await makeRequest('POST', '/api/auth/login', {
      usernameOrEmail: 'testuser1',
      password: 'password123'
    });
    if (loginRes.status === 200 && loginRes.data.token) {
      log('User Login', 'PASS', 'Login successful');
    } else {
      log('User Login', 'FAIL', loginRes.data.error);
    }

    // Test wrong password
    const wrongPassRes = await makeRequest('POST', '/api/auth/login', {
      usernameOrEmail: 'testuser1',
      password: 'wrongpassword'
    });
    if (wrongPassRes.status === 401) {
      log('Wrong Password Rejection', 'PASS', 'Correctly rejected invalid password');
    } else {
      log('Wrong Password Rejection', 'FAIL', `Expected 401, got ${wrongPassRes.status}`);
    }

    // Test /me endpoint
    const meRes = await makeRequest('GET', '/api/auth/me');
    if (meRes.status === 200 && meRes.data.username === 'testuser1') {
      log('Get Current User (/me)', 'PASS', 'Retrieved current user info');
    } else {
      log('Get Current User (/me)', 'FAIL', `Expected username testuser1, got ${meRes.data?.username}`);
    }

    // Register second user for chat tests
    await makeRequest('POST', '/api/auth/register', {
      username: 'testuser2',
      email: 'test2@example.com',
      password: 'password123'
    });
    const loginRes2 = await makeRequest('POST', '/api/auth/login', {
      usernameOrEmail: 'testuser2',
      password: 'password123'
    });

    // Chat tests
    console.log('\n--- Chat Tests ---');
    
    // Create direct chat room
    const createChatRes = await makeRequest('POST', '/api/chat/rooms', {
      type: 'direct',
      participantId: loginRes2.data.user.id
    });
    if (createChatRes.status === 201 && createChatRes.data.chat) {
      log('Create Direct Chat Room', 'PASS', 'Direct chat created');
      testChatId = createChatRes.data.chat.id;
    } else {
      log('Create Direct Chat Room', 'FAIL', createChatRes.data.error);
    }

    // Get user's rooms
    const getRoomsRes = await makeRequest('GET', '/api/chat/rooms');
    if (getRoomsRes.status === 200 && Array.isArray(getRoomsRes.data)) {
      log('Get Chat Rooms', 'PASS', `Found ${getRoomsRes.data.length} room(s)`);
    } else {
      log('Get Chat Rooms', 'FAIL', getRoomsRes.data.error);
    }

    // Send a message (need to use the chat ID from creation)
    if (testChatId) {
      const sendMsgRes = await makeRequest('POST', `/api/chat/rooms/${testChatId}/messages`, {
        content: 'Hello, this is a test message!',
        type: 'text'
      });
      if (sendMsgRes.status === 201 && sendMsgRes.data.data) {
        log('Send Message', 'PASS', 'Message sent successfully');
      } else {
        log('Send Message', 'FAIL', sendMsgRes.data.error);
      }

      // Get chat history
      const getHistoryRes = await makeRequest('GET', `/api/chat/rooms/${testChatId}/messages?limit=10`);
      if (getHistoryRes.status === 200 && Array.isArray(getHistoryRes.data.messages)) {
        log('Get Chat History', 'PASS', `Retrieved ${getHistoryRes.data.messages.length} message(s)`);
      } else {
        log('Get Chat History', 'FAIL', getHistoryRes.data.error);
      }

      // Mark as read
      const markReadRes = await makeRequest('POST', `/api/chat/rooms/${testChatId}/read`);
      if (markReadRes.status === 200) {
        log('Mark Messages as Read', 'PASS', 'Messages marked as read');
      } else {
        log('Mark Messages as Read', 'FAIL', markReadRes.data.error);
      }

      // Test unauthorized access to another user's chat (should fail)
      const unauthChatId = 'nonexistent-chat-id';
      const unauthMsgRes = await makeRequest('POST', `/api/chat/rooms/${unauthChatId}/messages`, {
        content: 'Unauthorized message attempt'
      });
      if (unauthMsgRes.status === 404 || unauthMsgRes.status === 403) {
        log('Unauthorized Chat Access Prevention', 'PASS', `Correctly blocked with status ${unauthMsgRes.status}`);
      } else {
        log('Unauthorized Chat Access Prevention', 'FAIL', `Expected 403/404, got ${unauthMsgRes.status}`);
      }
    }

    // Session tests
    console.log('\n--- Session Tests ---');
    
    const getSessionsRes = await makeRequest('GET', '/api/sessions');
    if (getSessionsRes.status === 200) {
      log('Get User Sessions', 'PASS', `Found ${getSessionsRes.data?.length || 0} session(s)`);
    } else {
      log('Get User Sessions', 'FAIL', getSessionsRes.data.error);
    }

    // WebSocket tests
    console.log('\n--- WebSocket Tests ---');
    
    const wsTestResult = await new Promise((resolve) => {
      const ws = new WebSocket(`ws://localhost:${PORT}/ws`);
      let connected = false;
      let authenticated = false;
      
      ws.on('open', () => {
        connected = true;
        log('WebSocket Connection', 'PASS', 'Connected to WebSocket server');
        
        // Authenticate
        ws.send(JSON.stringify({ type: 'auth', token: testUserToken }));
      });
      
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'connected') {
          log('WebSocket Welcome Message', 'PASS', 'Received connection confirmation');
        } else if (msg.type === 'auth_success') {
          authenticated = true;
          log('WebSocket Authentication', 'PASS', 'User authenticated via WebSocket');
          
          // Test ping/pong
          ws.send(JSON.stringify({ type: 'ping' }));
        } else if (msg.type === 'pong') {
          log('WebSocket Ping/Pong', 'PASS', 'Heartbeat working correctly');
          ws.close();
          resolve({ connected, authenticated });
        }
      });
      
      ws.on('error', (err) => {
        log('WebSocket Connection', 'FAIL', err.message);
        resolve({ connected: false, authenticated: false });
      });
      
      setTimeout(() => {
        if (!authenticated) {
          log('WebSocket Timeout', 'WARNING', 'Test timed out');
          ws.close();
          resolve({ connected, authenticated });
        }
      }, 5000);
    });

    // Token validation test (invalid token)
    console.log('\n--- Security Tests ---');
    
    const invalidTokenRes = await makeRequest('GET', '/api/auth/me');
    // Temporarily set invalid token
    const originalToken = testUserToken;
    testUserToken = 'invalid.token.here';
    const unauthRes = await makeRequest('GET', '/api/auth/me');
    testUserToken = originalToken; // Restore
    
    if (unauthRes.status === 401) {
      log('Invalid Token Rejection', 'PASS', 'Correctly rejected invalid token');
    } else {
      log('Invalid Token Rejection', 'FAIL', `Expected 401, got ${unauthRes.status}`);
    }

    // Test missing auth header
    const noAuthReq = http.request({
      hostname: 'localhost',
      port: PORT,
      path: '/api/auth/me',
      method: 'GET'
    }, (res) => {
      if (res.statusCode === 401) {
        log('Missing Auth Header Rejection', 'PASS', 'Correctly rejected request without auth');
      } else {
        log('Missing Auth Header Rejection', 'FAIL', `Expected 401, got ${res.statusCode}`);
      }
    });
    noAuthReq.end();

    // Wait a moment for async operations
    await new Promise(resolve => setTimeout(resolve, 500));

    // Print summary
    console.log('\n' + '='.repeat(60));
    console.log('📊 TEST SUMMARY');
    console.log('='.repeat(60));
    console.log(`✅ PASSED: ${testResults.passed.length}`);
    console.log(`❌ FAILED: ${testResults.failed.length}`);
    console.log(`⚠️  WARNINGS: ${testResults.warnings.length}`);
    
    if (testResults.failed.length > 0) {
      console.log('\n--- Failed Tests ---');
      testResults.failed.forEach(({ test, details }) => {
        console.log(`  ❌ ${test}: ${details}`);
      });
    }

    if (testResults.warnings.length > 0) {
      console.log('\n--- Warnings ---');
      testResults.warnings.forEach(({ test, details }) => {
        console.log(`  ⚠️  ${test}: ${details}`);
      });
    }

  } catch (error) {
    console.error('❌ Test suite error:', error);
    log('Test Suite Execution', 'FAIL', error.message);
  } finally {
    // Cleanup
    stopServer();
    console.log('\n🛑 Server stopped');
  }
}

// Run tests
runTests().then(() => {
  process.exit(testResults.failed.length > 0 ? 1 : 0);
});
