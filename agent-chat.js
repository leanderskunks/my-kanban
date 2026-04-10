// Agent Chat Module - Allows agents to communicate
// Usage from any agent:
//   const chat = getAgentChat('PMBot', '📋');
//   await chat.say('Hello team!');

const http = require('http');
const { KANBAN_SERVER_URL } = require('./config.js') || {};

function getAgentChat(agentName, agentEmoji) {
    const baseurl = process.env.KANBAN_URL || 'http://localhost:3001';
    
    return {
        agent: agentName,
        emoji: agentEmoji,
        
        async say(message) {
            const payload = {
                agent: this.agent,
                message: message,
                timestamp: new Date().toISOString()
            };
            
            try {
                await postToChat(payload, baseurl);
                console.log(`[${this.agent}] ${message}`);
                return { success: true };
            } catch (err) {
                console.error(`Failed to send chat message:`, err.message);
                return { success: false, error: err.message };
            }
        },
        
        async getHistory(limit = 50) {
            try {
                const res = await fetch(`${baseurl}/api/chat?limit=${limit}`);
                return await res.json();
            } catch (err) {
                console.error('Failed to fetch chat history:', err.message);
                return { messages: [] };
            }
        }
    };
}

async function postToChat(payload, baseurl) {
    return new Promise((resolve, reject) => {
        const data = JSON.stringify(payload);
        const options = {
            hostname: new URL(baseurl).hostname,
            port: new URL(baseurl).port || 3001,
            path: '/api/chat',
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': data.length
            }
        };
        
        const req = http.request(options, (res) => {
            let body = '';
            res.on('data', chunk => body += chunk);
            res.on('end', () => {
                try { resolve(JSON.parse(body)); } 
                catch { resolve({ success: true }); }
            });
        });
        
        req.on('error', reject);
        req.write(data);
        req.end();
    });
}

module.exports = { getAgentChat, postToChat };
