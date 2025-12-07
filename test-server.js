const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { executeQuery } = require('./config/database');

const app = express();
app.use(express.json());

// Simple login test endpoint
app.post('/test-login', async (req, res) => {
  try {
    const { email, password } = req.body;
    
    console.log('Login attempt:', { email, password });
    
    // Get user from database
    const users = await executeQuery(
      'SELECT id, email, password_hash, institute_name, subscription_status FROM users WHERE email = ?',
      [email]
    );
    
    console.log('Users found:', users.length);
    
    if (!users || users.length === 0) {
      return res.status(401).json({ error: 'User not found' });
    }
    
    const user = users[0];
    console.log('User:', { id: user.id, email: user.email });
    
    // Verify password
    const isPasswordValid = await bcrypt.compare(password, user.password_hash);
    console.log('Password valid:', isPasswordValid);
    
    if (!isPasswordValid) {
      return res.status(401).json({ error: 'Invalid password' });
    }
    
    // Generate JWT token
    const token = jwt.sign(
      { userId: user.id, email: user.email },
      process.env.JWT_SECRET || 'your-super-secret-jwt-key-change-this-in-production',
      { expiresIn: '7d' }
    );
    
    res.json({
      success: true,
      token,
      user: {
        id: user.id,
        email: user.email,
        institute_name: user.institute_name,
        subscription_status: user.subscription_status
      }
    });
    
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Login failed' });
  }
});

app.listen(3002, () => {
  console.log('Test server running on port 3002');
});
