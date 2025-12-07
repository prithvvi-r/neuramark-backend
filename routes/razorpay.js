const express = require('express');
const crypto = require('crypto');
const axios = require('axios');
const { executeQuery } = require('../config/database');
const { authenticateUser } = require('../middleware/auth');

const router = express.Router();

// Apply authentication to all routes
router.use(authenticateUser);

// POST /api/create-subscription - Create Razorpay subscription
router.post('/create-subscription', async (req, res) => {
  try {
    const userId = req.user.userId;
    const { planId } = req.body;
    
    if (!planId) {
      return res.status(400).json({ error: 'Plan ID is required' });
    }
    
    // Validate plan ID (you can add your plan IDs here)
    const validPlans = {
      'plan_basic': { name: 'Basic Plan', amount: 99900, description: '100 students' },
      'plan_standard': { name: 'Standard Plan', amount: 299900, description: '500 students' },
      'plan_premium': { name: 'Premium Plan', amount: 599900, description: '2000 students' }
    };
    
    if (!validPlans[planId]) {
      return res.status(400).json({ error: 'Invalid plan ID' });
    }
    
    const plan = validPlans[planId];
    
    // Create Razorpay subscription
    const subscriptionData = {
      plan_id: planId,
      customer_notify: 1,
      total_count: 12, // 12 months
      start_at: Math.floor(Date.now() / 1000) + 60, // Start after 1 minute
      expire_by: Math.floor(Date.now() / 1000) + (60 * 60 * 24 * 7), // Expire after 7 days if not paid
      notes: {
        user_id: userId.toString(),
        institute_name: req.user.instituteName
      }
    };
    
    // Create subscription via Razorpay API
    const razorpayResponse = await axios.post('https://api.razorpay.com/v1/subscriptions', subscriptionData, {
      auth: {
        username: process.env.RAZORPAY_KEY_ID,
        password: process.env.RAZORPAY_KEY_SECRET
      },
      headers: {
        'Content-Type': 'application/json'
      }
    });
    
    const subscription = razorpayResponse.data;
    
    // Save subscription ID to database
    await executeQuery(
      'UPDATE users SET razorpay_subscription_id = ? WHERE id = ?',
      [subscription.id, userId]
    );
    
    res.json({
      success: true,
      subscription_id: subscription.id,
      plan: plan,
      short_url: subscription.short_url
    });
    
  } catch (error) {
    console.error('Create subscription error:', error);
    res.status(500).json({ error: 'Failed to create subscription' });
  }
});

// POST /api/webhooks/razorpay - Handle Razorpay webhooks
router.post('/webhooks/razorpay', async (req, res) => {
  try {
    const webhookSignature = req.headers['x-razorpay-signature'];
    const webhookBody = JSON.stringify(req.body);
    
    if (!webhookSignature) {
      return res.status(400).json({ error: 'Webhook signature missing' });
    }
    
    // Verify webhook signature
    const expectedSignature = crypto
      .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET)
      .update(webhookBody)
      .digest('hex');
    
    if (webhookSignature !== expectedSignature) {
      console.error('Invalid webhook signature');
      return res.status(400).json({ error: 'Invalid signature' });
    }
    
    const event = req.body;
    const eventType = event.event;
    
    console.log(`Received Razorpay webhook: ${eventType}`);
    
    // Handle different webhook events
    switch (eventType) {
      case 'subscription.charged':
        await handleSubscriptionCharged(event);
        break;
        
      case 'subscription.cancelled':
        await handleSubscriptionCancelled(event);
        break;
        
      case 'subscription.halted':
        await handleSubscriptionHalted(event);
        break;
        
      case 'subscription.pending':
        await handleSubscriptionPending(event);
        break;
        
      default:
        console.log(`Unhandled webhook event: ${eventType}`);
    }
    
    res.json({ success: true });
    
  } catch (error) {
    console.error('Webhook processing error:', error);
    res.status(500).json({ error: 'Webhook processing failed' });
  }
});

// Handle subscription charged event
async function handleSubscriptionCharged(event) {
  try {
    const subscription = event.payload.subscription;
    const subscriptionId = subscription.id;
    
    // Find user by subscription ID
    const [users] = await executeQuery(
      'SELECT id FROM users WHERE razorpay_subscription_id = ?',
      [subscriptionId]
    );
    
    if (users && users.length > 0) {
      const userId = users[0].id;
      
      // Calculate next billing date (1 month from now)
      const nextBillingDate = new Date();
      nextBillingDate.setMonth(nextBillingDate.getMonth() + 1);
      
      // Update user subscription status
      await executeQuery(
        'UPDATE users SET subscription_status = ?, next_billing_date = ? WHERE id = ?',
        ['active', nextBillingDate, userId]
      );
      
      console.log(`Subscription activated for user ${userId}`);
    }
    
  } catch (error) {
    console.error('Error handling subscription charged:', error);
  }
}

// Handle subscription cancelled event
async function handleSubscriptionCancelled(event) {
  try {
    const subscription = event.payload.subscription;
    const subscriptionId = subscription.id;
    
    // Find user by subscription ID
    const [users] = await executeQuery(
      'SELECT id FROM users WHERE razorpay_subscription_id = ?',
      [subscriptionId]
    );
    
    if (users && users.length > 0) {
      const userId = users[0].id;
      
      // Update user subscription status
      await executeQuery(
        'UPDATE users SET subscription_status = ? WHERE id = ?',
        ['cancelled', userId]
      );
      
      console.log(`Subscription cancelled for user ${userId}`);
    }
    
  } catch (error) {
    console.error('Error handling subscription cancelled:', error);
  }
}

// Handle subscription halted event
async function handleSubscriptionHalted(event) {
  try {
    const subscription = event.payload.subscription;
    const subscriptionId = subscription.id;
    
    // Find user by subscription ID
    const [users] = await executeQuery(
      'SELECT id FROM users WHERE razorpay_subscription_id = ?',
      [subscriptionId]
    );
    
    if (users && users.length > 0) {
      const userId = users[0].id;
      
      // Update user subscription status
      await executeQuery(
        'UPDATE users SET subscription_status = ? WHERE id = ?',
        ['halted', userId]
      );
      
      console.log(`Subscription halted for user ${userId}`);
    }
    
  } catch (error) {
    console.error('Error handling subscription halted:', error);
  }
}

// Handle subscription pending event
async function handleSubscriptionPending(event) {
  try {
    const subscription = event.payload.subscription;
    const subscriptionId = subscription.id;
    
    // Find user by subscription ID
    const [users] = await executeQuery(
      'SELECT id FROM users WHERE razorpay_subscription_id = ?',
      [subscriptionId]
    );
    
    if (users && users.length > 0) {
      const userId = users[0].id;
      
      // Update user subscription status
      await executeQuery(
        'UPDATE users SET subscription_status = ? WHERE id = ?',
        ['past_due', userId]
      );
      
      console.log(`Subscription pending for user ${userId}`);
    }
    
  } catch (error) {
    console.error('Error handling subscription pending:', error);
  }
}

// GET /api/subscription/status - Get current subscription status
router.get('/subscription/status', async (req, res) => {
  try {
    const userId = req.user.userId;
    
    const [users] = await executeQuery(
      `SELECT subscription_status, razorpay_subscription_id, next_billing_date, created_at
       FROM users WHERE id = ?`,
      [userId]
    );
    
    if (!users || users.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    const user = users[0];
    
    // Calculate trial days remaining
    let trialDaysRemaining = 0;
    if (user.subscription_status === 'trial') {
      const trialStartDate = new Date(user.created_at);
      const trialEndDate = new Date(trialStartDate.getTime() + (7 * 24 * 60 * 60 * 1000)); // 7 days
      const now = new Date();
      
      if (trialEndDate > now) {
        trialDaysRemaining = Math.ceil((trialEndDate - now) / (24 * 60 * 60 * 1000));
      }
    }
    
    res.json({
      success: true,
      subscription: {
        status: user.subscription_status,
        subscription_id: user.razorpay_subscription_id,
        next_billing_date: user.next_billing_date,
        trial_days_remaining: trialDaysRemaining,
        is_active: user.subscription_status === 'active' || user.subscription_status === 'trial'
      }
    });
    
  } catch (error) {
    console.error('Get subscription status error:', error);
    res.status(500).json({ error: 'Failed to fetch subscription status' });
  }
});

module.exports = router;
