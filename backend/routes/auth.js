/**
 * Authentication Routes
 * - User registration and login
 * - JWT token generation and validation
 */

import express from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { v4 as uuidv4 } from 'uuid';

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-in-production';
const TOKEN_EXPIRY = process.env.TOKEN_EXPIRY || '24h';
const SALT_ROUNDS = 10;

// Middleware to authenticate requests
export const authMiddleware = async (req, res, next) => {
  try {
    // Get token from Authorization header
    const authHeader = req.headers.authorization;
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'No token provided' });
    }

    const token = authHeader.substring(7); // Remove 'Bearer '
    
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      req.user = decoded;
      next();
    } catch (error) {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
  } catch (error) {
    console.error('Auth middleware error:', error);
    res.status(500).json({ error: 'Authentication failed' });
  }
};

// POST /api/auth/register - Register a new user
router.post('/register', async (req, res) => {
  try {
    const { username, email, password } = req.body;

    // Validate input
    if (!username || !email || !password) {
      return res.status(400).json({ error: 'Username, email, and password are required' });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long' });
    }

    const users = req.app.get('users');

    // Check if username or email already exists
    for (const [id, user] of users) {
      if (user.username === username || user.email === email) {
        return res.status(409).json({ error: 'Username or email already taken' });
      }
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);

    // Create user
    const userId = uuidv4();
    users.set(userId, {
      id: userId,
      username,
      email,
      password: hashedPassword,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });

    console.log(`New user registered: ${username} (${email})`);

    // Generate token
    const token = jwt.sign(
      { userId, username, email },
      JWT_SECRET,
      { expiresIn: TOKEN_EXPIRY }
    );

    res.status(201).json({
      message: 'User registered successfully',
      user: {
        id: userId,
        username,
        email,
        createdAt: new Date().toISOString()
      },
      token
    });
  } catch (error) {
    console.error('Register error:', error);
    res.status(500).json({ error: 'Registration failed' });
  }
});

// POST /api/auth/login - Login user
router.post('/login', async (req, res) => {
  try {
    const { usernameOrEmail, password } = req.body;

    if (!usernameOrEmail || !password) {
      return res.status(400).json({ error: 'Username/email and password are required' });
    }

    const users = req.app.get('users');

    // Find user by username or email
    let user = null;
    for (const [id, userData] of users) {
      if (userData.username === usernameOrEmail || userData.email === usernameOrEmail) {
        user = userData;
        break;
      }
    }

    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // Verify password
    const isValidPassword = await bcrypt.compare(password, user.password);
    
    if (!isValidPassword) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // Generate token
    const token = jwt.sign(
      { userId: user.id, username: user.username, email: user.email },
      JWT_SECRET,
      { expiresIn: TOKEN_EXPIRY }
    );

    console.log(`User logged in: ${user.username}`);

    res.json({
      message: 'Login successful',
      user: {
        id: user.id,
        username: user.username,
        email: user.email
      },
      token
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Login failed' });
  }
});

// POST /api/auth/refresh - Refresh access token
router.post('/refresh', authMiddleware, (req, res) => {
  try {
    const newToken = jwt.sign(
      { userId: req.user.userId, username: req.user.username, email: req.user.email },
      JWT_SECRET,
      { expiresIn: TOKEN_EXPIRY }
    );

    res.json({ token: newToken });
  } catch (error) {
    console.error('Refresh error:', error);
    res.status(500).json({ error: 'Token refresh failed' });
  }
});

// GET /api/auth/me - Get current user info
router.get('/me', authMiddleware, (req, res) => {
  try {
    const users = req.app.get('users');
    const user = users.get(req.user.userId);

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Remove password from response
    const { password, ...userWithoutPassword } = user;
    
    res.json(userWithoutPassword);
  } catch (error) {
    console.error('Get me error:', error);
    res.status(500).json({ error: 'Failed to get user info' });
  }
});

// PUT /api/auth/me - Update current user info
router.put('/me', authMiddleware, async (req, res) => {
  try {
    const { username, email, password } = req.body;
    const users = req.app.get('users');
    const user = users.get(req.user.userId);

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Update fields
    let updated = false;

    if (username && username !== user.username) {
      // Check if new username is taken
      for (const [id, userData] of users) {
        if (userData.id !== user.id && userData.username === username) {
          return res.status(409).json({ error: 'Username already taken' });
        }
      }
      user.username = username;
      updated = true;
    }

    if (email && email !== user.email) {
      // Check if new email is taken
      for (const [id, userData] of users) {
        if (userData.id !== user.id && userData.email === email) {
          return res.status(409).json({ error: 'Email already taken' });
        }
      }
      user.email = email;
      updated = true;
    }

    if (password) {
      if (password.length < 6) {
        return res.status(400).json({ error: 'Password must be at least 6 characters long' });
      }
      user.password = await bcrypt.hash(password, SALT_ROUNDS);
      updated = true;
    }

    if (updated) {
      user.updatedAt = new Date().toISOString();
      users.set(req.user.userId, user);
    }

    // Generate new token with updated info
    const token = jwt.sign(
      { userId: user.id, username: user.username, email: user.email },
      JWT_SECRET,
      { expiresIn: TOKEN_EXPIRY }
    );

    res.json({ message: 'User updated successfully', token });
  } catch (error) {
    console.error('Update me error:', error);
    res.status(500).json({ error: 'Failed to update user' });
  }
});

// DELETE /api/auth/me - Delete current user account
router.delete('/me', authMiddleware, (req, res) => {
  try {
    const users = req.app.get('users');
    
    if (users.has(req.user.userId)) {
      users.delete(req.user.userId);
      console.log(`User deleted: ${req.user.userId}`);
    }

    res.json({ message: 'Account deleted successfully' });
  } catch (error) {
    console.error('Delete me error:', error);
    res.status(500).json({ error: 'Failed to delete account' });
  }
});

export default router;
