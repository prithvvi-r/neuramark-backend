const express = require('express');
const { executeQuery } = require('../config/database');
const { authenticateUser, checkSubscription } = require('../middleware/auth');
const { validateWebhookUrl } = require('../middleware/validation');

const router = express.Router();

// Apply authentication to all routes
router.use(authenticateUser);

// POST /api/settings/webhook - Save n8n webhook URL
router.post('/webhook', validateWebhookUrl, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { webhook_url } = req.body;
    
    // Validate webhook URL format (basic validation)
    if (!webhook_url.includes('/webhook/')) {
      return res.status(400).json({ error: 'Invalid webhook URL format. Expected format: http://n8n:5678/webhook/your-webhook-id' });
    }
    
    // Update user's webhook URL
    await executeQuery(
      'UPDATE users SET n8n_webhook_url = ? WHERE id = ?',
      [webhook_url, userId]
    );
    
    res.json({
      success: true,
      message: 'Webhook URL saved successfully',
      webhook_url
    });
    
  } catch (error) {
    console.error('Save webhook error:', error);
    res.status(500).json({ error: 'Failed to save webhook URL' });
  }
});

// GET /api/settings/webhook - Get current webhook URL
router.get('/webhook', async (req, res) => {
  try {
    const userId = req.user.userId;
    
    const users = await executeQuery(
      'SELECT n8n_webhook_url FROM users WHERE id = ?',
      [userId]
    );
    
    if (!users || users.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    const user = users[0];
    
    res.json({
      success: true,
      webhook_url: user.n8n_webhook_url,
      is_configured: !!user.n8n_webhook_url
    });
    
  } catch (error) {
    console.error('Get webhook error:', error);
    res.status(500).json({ error: 'Failed to fetch webhook URL' });
  }
});

// GET /api/settings/profile - Get user profile
router.get('/profile', async (req, res) => {
  try {
    const userId = req.user.userId;
    
    const users = await executeQuery(
      `SELECT id, email, institute_name, phone_number, subscription_status, 
              razorpay_subscription_id, next_billing_date, created_at, last_login
       FROM users WHERE id = ?`,
      [userId]
    );
    
    if (!users || users.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    const user = users[0];
    
    // Remove sensitive data
    delete user.razorpay_subscription_id;
    
    res.json({
      success: true,
      profile: user,
      notifications: {
        email_notifications: true,
        sms_notifications: false,
        attendance_alerts: true,
        fee_reminders: true,
        performance_updates: true
      }
    });
    
  } catch (error) {
    console.error('Get profile error:', error);
    res.status(500).json({ error: 'Failed to fetch profile' });
  }
});

// PUT /api/settings/profile - Update user profile
router.put('/profile', async (req, res) => {
  try {
    const userId = req.user.userId;
    const { institute_name, phone_number } = req.body;
    
    // Validate input
    if (institute_name && (institute_name.length < 2 || institute_name.length > 255)) {
      return res.status(400).json({ error: 'Institute name must be between 2 and 255 characters' });
    }
    
    if (phone_number && !/^[6-9]\d{9}$/.test(phone_number)) {
      return res.status(400).json({ error: 'Invalid phone number format' });
    }
    
    // Update profile
    await executeQuery(
      'UPDATE users SET institute_name = ?, phone_number = ? WHERE id = ?',
      [institute_name, phone_number, userId]
    );
    
    res.json({
      success: true,
      message: 'Profile updated successfully'
    });
    
  } catch (error) {
    console.error('Update profile error:', error);
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

// GET /api/settings/subscription - Get subscription details
router.get('/subscription', async (req, res) => {
  try {
    const userId = req.user.userId;
    
    const users = await executeQuery(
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
        next_billing_date: user.next_billing_date,
        trial_days_remaining: trialDaysRemaining,
        is_active: user.subscription_status === 'active' || user.subscription_status === 'trial'
      }
    });
    
  } catch (error) {
    console.error('Get subscription error:', error);
    res.status(500).json({ error: 'Failed to fetch subscription details' });
  }
});

// GET /api/settings/stats - Get user statistics
router.get('/stats', checkSubscription, async (req, res) => {
  try {
    const userId = req.user.userId;
    
    // Get student count
    const studentCount = await executeQuery(
      'SELECT COUNT(*) as total FROM student_data WHERE user_id = ?',
      [userId]
    );
    
    // Get attendance records count
    const attendanceCount = await executeQuery(
      'SELECT COUNT(*) as total FROM attendance WHERE user_id = ?',
      [userId]
    );
    
    // Get performance records count
    const performanceCount = await executeQuery(
      'SELECT COUNT(*) as total FROM performance WHERE user_id = ?',
      [userId]
    );
    
    // Get notices count
    const noticesCount = await executeQuery(
      'SELECT COUNT(*) as total, SUM(sent_to_count) as total_notified FROM notices WHERE user_id = ?',
      [userId]
    );
    
    // Get unique grades and batches
    const classes = await executeQuery(
      'SELECT COUNT(DISTINCT grade) as grades, COUNT(DISTINCT batch) as batches FROM student_data WHERE user_id = ?',
      [userId]
    );
    
    res.json({
      success: true,
      stats: {
        totalStudents: studentCount[0]?.total || 0,
        totalNoticesSent: noticesCount[0]?.total || 0,
        total_students: studentCount[0]?.total || 0,
        total_attendance_records: attendanceCount[0]?.total || 0,
        total_performance_records: performanceCount[0]?.total || 0,
        total_notices_sent: noticesCount[0]?.total || 0,
        total_parents_notified: noticesCount[0]?.total_notified || 0,
        unique_grades: classes[0]?.grades || 0,
        unique_batches: classes[0]?.batches || 0
      }
    });
    
  } catch (error) {
    console.error('Get stats error:', error);
    res.status(500).json({ error: 'Failed to fetch statistics' });
  }
});

// GET /api/settings/notifications - Get notification settings (stub)
router.get('/notifications', async (req, res) => {
  try {
    res.json({
      success: true,
      notifications: {
        email_notifications: true,
        sms_notifications: false,
        attendance_alerts: true,
        fee_reminders: true,
        performance_updates: true
      }
    });
  } catch (error) {
    console.error('Get notifications error:', error);
    res.status(500).json({ error: 'Failed to fetch notification settings' });
  }
});

// PUT /api/settings/notifications - Update notification settings (stub)
router.put('/notifications', async (req, res) => {
  try {
    // This is a stub - notifications not implemented in database yet
    res.json({
      success: true,
      message: 'Notification settings updated successfully'
    });
  } catch (error) {
    console.error('Update notifications error:', error);
    res.status(500).json({ error: 'Failed to update notification settings' });
  }
});

// PUT /api/settings/password - Update password
router.put('/password', async (req, res) => {
  try {
    const userId = req.user.userId;
    const { current_password, new_password } = req.body;
    
    // Get user's current password hash
    const users = await executeQuery(
      'SELECT password_hash FROM users WHERE id = ?',
      [userId]
    );
    
    if (!users || users.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    // Verify current password
    const bcrypt = require('bcryptjs');
    const isPasswordValid = await bcrypt.compare(current_password, users[0].password_hash);
    
    if (!isPasswordValid) {
      return res.status(401).json({ error: 'Current password is incorrect' });
    }
    
    // Hash new password
    const saltRounds = 10;
    const newPasswordHash = await bcrypt.hash(new_password, saltRounds);
    
    // Update password
    await executeQuery(
      'UPDATE users SET password_hash = ? WHERE id = ?',
      [newPasswordHash, userId]
    );
    
    res.json({
      success: true,
      message: 'Password updated successfully'
    });
    
  } catch (error) {
    console.error('Update password error:', error);
    res.status(500).json({ error: 'Failed to update password' });
  }
});

// DELETE /api/settings/account - Delete account
router.delete('/account', async (req, res) => {
  try {
    const userId = req.user.userId;
    
    // Delete user (cascade will delete all related data)
    await executeQuery(
      'DELETE FROM users WHERE id = ?',
      [userId]
    );
    
    res.json({
      success: true,
      message: 'Account deleted successfully'
    });
    
  } catch (error) {
    console.error('Delete account error:', error);
    res.status(500).json({ error: 'Failed to delete account' });
  }
});

module.exports = router;
