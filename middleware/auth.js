const jwt = require('jsonwebtoken');
const { executeQuery } = require('../config/database');

// Authenticate user middleware
const authenticateUser = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Access token required' });
    }
    
    const token = authHeader.substring(7); // Remove 'Bearer ' prefix
    
    // Verify JWT token
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    
    // Get user from database to ensure they still exist
    const users = await executeQuery(
      'SELECT id, email, institute_name, subscription_status, n8n_webhook_url FROM users WHERE id = ?',
      [decoded.userId]
    );
    
    if (!users || users.length === 0) {
      return res.status(401).json({ error: 'User not found' });
    }
    
    const user = users[0];
    
    // Add user info to request object
    req.user = {
      userId: user.id,
      email: user.email,
      instituteName: user.institute_name,
      subscriptionStatus: user.subscription_status,
      n8nWebhookUrl: user.n8n_webhook_url
    };
    
    next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError') {
      return res.status(401).json({ error: 'Invalid token' });
    } else if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Token expired' });
    }
    
    console.error('Authentication error:', error);
    return res.status(500).json({ error: 'Authentication failed' });
  }
};

// Check subscription status middleware
const checkSubscription = (req, res, next) => {
  const { subscriptionStatus } = req.user;
  
  // Allow access for trial and active subscriptions
  if (subscriptionStatus === 'trial' || subscriptionStatus === 'active') {
    return next();
  }
  
  // Block access for cancelled, past_due, or halted subscriptions
  return res.status(403).json({ 
    error: 'Subscription required',
    message: 'Please subscribe to continue using the service',
    subscriptionStatus 
  });
};

// Optional authentication (for routes that can work with or without auth)
const optionalAuth = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      // No token provided, continue without user info
      req.user = null;
      return next();
    }
    
    const token = authHeader.substring(7);
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    
    const users = await executeQuery(
      'SELECT id, email, institute_name, subscription_status FROM users WHERE id = ?',
      [decoded.userId]
    );
    
    if (users && users.length > 0) {
      const user = users[0];
      req.user = {
        userId: user.id,
        email: user.email,
        instituteName: user.institute_name,
        subscriptionStatus: user.subscription_status
      };
    } else {
      req.user = null;
    }
    
    next();
  } catch (error) {
    // If token is invalid, continue without user info
    req.user = null;
    next();
  }
};

module.exports = {
  authenticateUser,
  checkSubscription,
  optionalAuth
};
