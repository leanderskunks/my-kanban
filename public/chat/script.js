// Configuration
const API_BASE_URL = '/api';
let ws = null;
let connectedAgent = '';

// DOM Elements
const messageArea = document.getElementById('message-area');
const chatForm = document.getElementById('chat-form');
const messageInput = document.getElementById('message-input');
const agentSelect = document.getElementById('agent-select');

// Initialize
document.addEventListener('DOMContentLoaded', () => {
    setupEventListeners();
    connectWebSocket();
});

function setupEventListeners() {
    // Handle form submission
    chatForm.addEventListener('submit', handleSubmit);

    // Auto-resize textarea
    messageInput.addEventListener('input', function() {
        this.style.height = 'auto';
        this.style.height = Math.min(this.scrollHeight, 120) + 'px';
    });

    // Handle agent selection change
    agentSelect.addEventListener('change', handleAgentChange);
}

function handleSubmit(e) {
    e.preventDefault();
    
    const message = messageInput.value.trim();
    if (!message) return;

    // Validate agent is selected
    if (!connectedAgent) {
        alert('Please select an agent first!');
        agentSelect.focus();
        return;
    }

    // Send via WebSocket if connected, otherwise fallback to API
    if (ws && ws.readyState === WebSocket.OPEN) {
        const payload = {
            type: 'message',
            content: message,
            agent: connectedAgent
        };
        ws.send(JSON.stringify(payload));
    } else {
        sendMessageViaAPI(message, connectedAgent);
    }

    // Display sent message
    displayMessage(message, 'sent');
    
    // Clear input and reset height
    messageInput.value = '';
    messageInput.style.height = 'auto';
}

function handleAgentChange(e) {
    const newAgent = e.target.value;
    if (newAgent !== connectedAgent) {
        // Disconnect old connection if exists
        if (ws) {
            ws.close();
        }
        
        connectedAgent = newAgent;
        connectWebSocket();
        
        // Show welcome message for selected agent
        showWelcomeMessage(newAgent);
    }
}

function displayMessage(content, type) {
    const time = new Date().toLocaleTimeString([], { 
        hour: '2-digit', 
        minute: '2-digit' 
    });
    
    const messageDiv = document.createElement('div');
    messageDiv.className = `message ${type}`;
    messageDiv.innerHTML = `
        <div class="message-bubble">
            ${escapeHtml(content)}
            <span class="timestamp">${time}</span>
        </div>
    `;
    
    // Remove welcome message if it exists
    const welcomeMsg = messageArea.querySelector('.welcome-message');
    if (welcomeMsg) {
        welcomeMsg.remove();
    }
    
    messageArea.appendChild(messageDiv);
    scrollToBottom();
}

function showWelcomeMessage(agentName) {
    const agentLabel = agentSelect.options[agentSelect.selectedIndex]?.text || 'Agent';
    messageArea.innerHTML = `
        <div class="welcome-message">
            <p>Connected to ${agentLabel}</p>
            <p>Type a message to start...</p>
        </div>
    `;
}

function scrollToBottom() {
    messageArea.scrollTop = messageArea.scrollHeight;
}

// WebSocket Connection
function connectWebSocket() {
    if (!connectedAgent) return;

    // Determine WebSocket URL based on environment
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws/chat`;

    console.log(`Connecting to ${wsUrl}...`);
    
    ws = new WebSocket(wsUrl);

    ws.onopen = () => {
        console.log('WebSocket connected');
    };

    ws.onmessage = (event) => {
        try {
            const data = JSON.parse(event.data);
            if (data.type === 'response' || data.type === 'message') {
                displayMessage(data.content, 'received');
            }
        } catch (e) {
            // Raw text response
            displayMessage(event.data, 'received');
        }
    };

    ws.onclose = () => {
        console.log('WebSocket disconnected');
    };

    ws.onerror = (error) => {
        console.error('WebSocket error:', error);
    };
}

// Fallback API call
async function sendMessageViaAPI(message, agent) {
    try {
        const response = await fetch(`${API_BASE_URL}/chat/send`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ message, agent })
        });

        if (response.ok) {
            const data = await response.json();
            if (data.response) {
                displayMessage(data.response, 'received');
            }
        } else {
            console.error('Failed to send message:', response.statusText);
            displayMessage('Error: Could not connect to server', 'received');
        }
    } catch (error) {
        console.error('Error sending message:', error);
        displayMessage('Error: Network request failed', 'received');
    }
}

// Utility function to escape HTML
function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML.replace(/\n/g, '<br>');
}
