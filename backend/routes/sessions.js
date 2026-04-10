/**
 * Session Management Routes
 * - Create, list, and manage user sessions
 * - Track active connections and session activity
 */

import express from 'express';
const router = express.Router();
import { authMiddleware } from './auth.js';

// Apply auth middleware to all session routes
router.use(authMiddleware);

// GET /api/sessions - Get current user's active sessions
router.get('/', async (req, res) => {
  try {
    const userId = req.user.userId;
    const sessions = req.app.get('sessions');
    
    // Filter sessions for current user
    const userSessions = [];
    
    for (const [sessionId, sessionData] of sessions) {
      if (sessionData.userId === userId) {
        // Update last activity to now (session is still active)
        sessionData.lastActivity = Date.now();
        sessions.set(sessionId, sessionData);
        
        userSessions.push({
          id: sessionId,
          device: sessionData.device || 'Unknown',
          ip: sessionData.ip,
          userAgent: sessionData.userAgent,
          createdAt: sessionData.createdAt,
          lastActivity: sessionData.lastActivity
        });
      }
    }

    // Sort by last activity descending (most recent first)
    userSessions.sort((a, b) => b.lastActivity - a.lastActivity);

    res.json(userSessions);
  } catch (error) {
    console.error('Get sessions error:', error);
    res.status(500).json({ error: 'Failed to get sessions' });
  }
});

// DELETE /api/sessions/:sessionId - Terminate a specific session
router.delete('/:sessionId', async (req, res) => {
  try {
    const { sessionId } = req.params;
    const userId = req.user.userId;
    const sessions = req.app.get('sessions');
    
    const sessionData = sessions.get(sessionId);
    
    if (!sessionData) {
      return res.status(404).json({ error: 'Session not found' });
    }

    // Only user can delete their own sessions, or admin (if implemented)
    if (sessionData.userId !== userId) {
      return res.status(403).json({ error: 'Not authorized to terminate this session' });
    }

    sessions.delete(sessionId);
    console.log(`Session terminated: ${sessionId}`);

    res.json({ message: 'Session terminated successfully' });
  } catch (error) {
    console.error('Terminate session error:', error);
    res.status(500).json({ error: 'Failed to terminate session' });
  }
});

// DELETE /api/sessions/other - Terminate all other sessions (keep current)
router.delete('/other', async (req, res) => {
  try {
    const userId = req.user.userId;
    const sessions = req.app.get('sessions');
    
    let terminatedCount = 0;
    
    for (const [sessionId, sessionData] of sessions) {
      if (sessionData.userId === userId && sessionId !== req.headers['x-session-id']) {
        sessions.delete(sessionId);
        terminatedCount++;
      }
    }

    console.log(`Terminated ${terminatedCount} other sessions for user ${userId}`);

    res.json({ 
      message: 'Other sessions terminated successfully',
      count: terminatedCount 
    });
  } catch (error) {
    console.error('Terminate other sessions error:', error);
    res.status(500).json({ error: 'Failed to terminate sessions' });
  }
});

// DELETE /api/sessions/all - Terminate all sessions for current user
router.delete('/all', async (req, res) => {
  try {
    const userId = req.user.userId;
    const sessions = req.app.get('sessions');
    
    let terminatedCount = 0;
    
    for (const [sessionId, sessionData] of sessions) {
      if (sessionData.userId === userId) {
        sessions.delete(sessionId);
        terminatedCount++;
      }
    }

    console.log(`Terminated all ${terminatedCount} sessions for user ${userId}`);

    res.json({ 
      message: 'All sessions terminated successfully',
      count: terminatedCount 
    });
  } catch (error) {
    console.error('Terminate all sessions error:', error);
    res.status(500).json({ error: 'Failed to terminate sessions' });
  }
});

// Session tracking middleware - called on auth success
export const trackSession = async (req, res, next) => {
  try {
    const userId = req.user.userId;
    const sessions = req.app.get('sessions');
    
    // Generate session ID or use existing one from token
    const sessionId = uuidv4();
    
    const sessionData = {
      id: sessionId,
      userId,
      ip: req.ip || req.socket.remoteAddress,
      userAgent: req.headers['user-agent'] || 'Unknown',
      device: detectDevice(req.headers['user-agent']),
      createdAt: Date.now(),
      lastActivity: Date.now()
    };

    sessions.set(sessionId, sessionData);
    
    // Attach session info to response headers
    res.setHeader('X-Session-ID', sessionId);
    
    console.log(`New session created for user ${userId} from ${sessionData.ip}`);
    
    next();
  } catch (error) {
    console.error('Track session error:', error);
    next(); // Continue even if tracking fails
  }
};

// Helper function to detect device type
function detectDevice(userAgent) {
  if (!userAgent) return 'Unknown';
  
  const ua = userAgent.toLowerCase();
  
  if (ua.includes('mobile') || ua.includes('android')) return 'Mobile';
  if (ua.includes('tablet') || ua.includes('ipad')) return 'Tablet';
  if (ua.includes('mac')) return 'Mac';
  if (ua.includes('win')) return 'Windows';
  if (ua.includes('linux')) return 'Linux';
  
  return 'Desktop';
}

// Import uuid for session ID generation
import { v4 as uuidv4 } from 'uuid';

export default router;
