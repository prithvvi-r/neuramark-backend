const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { executeQuery } = require('../config/database');
const { validateLogin, validateSignup } = require('../middleware/validation');
const { authLimiter } = require('../middleware/rateLimit');

const router = express.Router();

// POST /api/login
router.post('/login', authLimiter, validateLogin, async (req, res) => {
  try {
    const { email, password } = req.body;
    
    // Get user from database
    const users = await executeQuery(
      'SELECT id, email, password_hash, institute_name, subscription_status FROM users WHERE email = ?',
      [email]
    );
    
    if (!users || users.length === 0) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    
    const user = users[0];
    
    // Verify password
    const isPasswordValid = await bcrypt.compare(password, user.password_hash);
    if (!isPasswordValid) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    
    // Update last login
    await executeQuery(
      'UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = ?',
      [user.id]
    );
    
    // Generate JWT token
    const token = jwt.sign(
      { 
        userId: user.id, 
        email: user.email,
        instituteName: user.institute_name 
      },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );
    
    // Return user data (excluding password)
    const userData = {
      id: user.id,
      email: user.email,
      institute_name: user.institute_name,
      subscription_status: user.subscription_status
    };
    
    res.json({
      success: true,
      token,
      user: userData
    });
    
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Login failed' });
  }
});

// POST /api/signup
router.post('/signup', authLimiter, validateSignup, async (req, res) => {
  try {
    const { email, password, institute_name, phone_number } = req.body;
    
    // Check if user already exists
    const existingUsers = await executeQuery(
      'SELECT id FROM users WHERE email = ?',
      [email]
    );
    
    if (existingUsers && existingUsers.length > 0) {
      return res.status(400).json({ error: 'User already exists with this email' });
    }
    
    // Hash password
    const saltRounds = 10;
    const passwordHash = await bcrypt.hash(password, saltRounds);
    
    // Create new user
    const result = await executeQuery(
      'INSERT INTO users (email, password_hash, institute_name, phone_number, subscription_status) VALUES (?, ?, ?, ?, ?)',
      [email, passwordHash, institute_name, phone_number || null, 'trial']
    );
    
    const userId = result.insertId;
    
    // Generate JWT token
    const token = jwt.sign(
      { 
        userId, 
        email,
        instituteName: institute_name 
      },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );
    
    // Return user data
    const userData = {
      id: userId,
      email,
      institute_name,
      subscription_status: 'trial'
    };
    
    res.status(201).json({
      success: true,
      token,
      user: userData
    });
    
  } catch (error) {
    console.error('Signup error:', error);
    res.status(500).json({ error: 'Signup failed' });
  }
});

// POST /api/logout (optional - mainly for clearing token on frontend)
router.post('/logout', (req, res) => {
  // Since we're using stateless JWT tokens, logout is handled on the frontend
  // by removing the token from localStorage
  res.json({ success: true, message: 'Logged out successfully' });
});

module.exports = router;
