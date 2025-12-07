const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken');

// Extract user ID from JWT token if available
const extractUserId = (req) => {
  try {
    // Check if user is already authenticated (from middleware)
    if (req.user && req.user.userId) {
      return `user:${req.user.userId}`;
    }
    
    // Try to extract from JWT token in Authorization header
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.substring(7);
      try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        if (decoded && decoded.userId) {
          return `user:${decoded.userId}`;
        }
      } catch (error) {
        // Token invalid or expired, fall back to IP
      }
    }
  } catch (error) {
    // Fall through to IP-based
  }
  
  // Fallback to IP if not authenticated
  return req.ip || req.connection.remoteAddress || 'unknown';
};

// User-based rate limiter (uses user ID from JWT token)
const createUserRateLimiter = (windowMs, max, message) => {
  return rateLimit({
    windowMs,
    max,
    message,
    standardHeaders: true,
    legacyHeaders: false,
    // Use user ID as key instead of IP
    keyGenerator: extractUserId,
    // Skip rate limiting for health checks
    skip: (req) => {
      return req.path === '/health' || req.path === '/api/health';
    },
  });
};

// Strict rate limiter for authentication endpoints (IP-based)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // Increased from 5 to 10 for better UX
  message: { error: 'Too many authentication attempts, please try again later' },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.ip || req.connection.remoteAddress,
});

// General API rate limiter (user-based, more lenient)
const apiLimiter = createUserRateLimiter(
  15 * 60 * 1000, // 15 minutes
  500, // 500 requests per 15 minutes per user (much more reasonable)
  { error: 'Too many requests, please try again later' }
);

// Strict rate limiter for write operations (POST, PUT, DELETE)
const writeLimiter = createUserRateLimiter(
  15 * 60 * 1000, // 15 minutes
  200, // 200 write requests per 15 minutes per user
  { error: 'Too many write operations, please try again later' }
);

// Very lenient rate limiter for read operations (GET)
const readLimiter = createUserRateLimiter(
  1 * 60 * 1000, // 1 minute
  100, // 100 read requests per minute per user
  { error: 'Too many read requests, please try again later' }
);

module.exports = {
  authLimiter,
  apiLimiter,
  writeLimiter,
  readLimiter,
  createUserRateLimiter,
};

