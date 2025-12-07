const express = require('express');
const axios = require('axios');
const { executeQuery } = require('../config/database');
const { authenticateUser, checkSubscription } = require('../middleware/auth');
const { validateFeeNotification } = require('../middleware/validation');

const router = express.Router();

// Apply authentication and subscription check to all routes
router.use(authenticateUser);
router.use(checkSubscription);

// GET /api/notifications - Base route (for frontend sanity check)
router.get('/', (req, res) => {
  res.json({
    success: true,
    message: 'Notifications API is active',
    notifications: [], // History not persisted yet; return empty list for UI
    available_routes: [
      '/api/notifications/fee-reminder',
      '/api/notifications/fee-status',
      '/api/notifications/fee-defaulters',
      '/api/notifications/send'
    ]
  });
});


// POST /api/notifications/fee-reminder - Send fee reminders to parents
router.post('/fee-reminder', validateFeeNotification, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { grade, batch } = req.body;
    
    // Get students with pending fees
    const students = await executeQuery(
      `SELECT student_id, name, parent_name, whatsapp_number, total_fee, fee_paid
       FROM student_data 
       WHERE user_id = ? AND grade = ? AND batch = ?
       AND (total_fee - fee_paid) > 0
       ORDER BY (total_fee - fee_paid) DESC`,
      [userId, grade, batch]
    );
    
    if (!students || students.length === 0) {
      return res.status(400).json({ 
        success: false, 
        message: 'No students with pending fees found in this grade and batch' 
      });
    }
    
    // Calculate total pending amount
    const totalPendingAmount = students.reduce((sum, student) => {
      return sum + (parseFloat(student.total_fee) - parseFloat(student.fee_paid));
    }, 0);
    
    // Get user's n8n webhook URL and institute name
    const users = await executeQuery(
      'SELECT n8n_webhook_url, institute_name FROM users WHERE id = ?',
      [userId]
    );
    
    const user = users[0];
    
    if (!user.n8n_webhook_url) {
      return res.status(400).json({ 
        error: 'WhatsApp integration not configured. Please set up your webhook URL in settings.' 
      });
    }
    
    // Prepare webhook payload
    const webhookPayload = {
      user_id: userId,
      message_type: 'fee_reminder',
      grade,
      batch,
      institute_name: user.institute_name,
      students: students.map(student => ({
        student_id: student.student_id,
        name: student.name,
        parent_name: student.parent_name,
        whatsapp_number: student.whatsapp_number,
        total_fee: parseFloat(student.total_fee),
        fee_paid: parseFloat(student.fee_paid),
        remaining_fee: parseFloat(student.total_fee) - parseFloat(student.fee_paid)
      })),
      total_students: students.length,
      total_pending_amount: totalPendingAmount,
      timestamp: new Date().toISOString()
    };
    
    // Send to n8n webhook
    try {
      await axios.post(user.n8n_webhook_url, webhookPayload, {
        timeout: 10000,
        headers: {
          'Content-Type': 'application/json'
        }
      });
      
      res.json({
        success: true,
        message: `Fee reminders sent to ${students.length} students`,
        total_students: students.length,
        total_pending_amount: Math.round(totalPendingAmount * 100) / 100,
        students_notified: students.map(student => ({
          student_id: student.student_id,
          name: student.name,
          remaining_fee: parseFloat(student.total_fee) - parseFloat(student.fee_paid)
        }))
      });
      
    } catch (webhookError) {
      console.error('n8n webhook error:', webhookError.message);
      res.status(500).json({ 
        error: 'Failed to send fee reminders. Please check your webhook configuration.' 
      });
    }
    
  } catch (error) {
    console.error('Fee reminder error:', error);
    res.status(500).json({ error: 'Failed to send fee reminders' });
  }
});

// POST /api/notifications/send - Send generic notifications to selected students
router.post('/send', async (req, res) => {
  try {
    const userId = req.user.userId;
    const { student_ids, title, message, type = 'general' } = req.body;

    if (!Array.isArray(student_ids) || student_ids.length === 0) {
      return res.status(400).json({ error: 'student_ids must be a non-empty array' });
    }
    if (!title || !String(title).trim()) {
      return res.status(400).json({ error: 'Title is required' });
    }
    if (!message || !String(message).trim()) {
      return res.status(400).json({ error: 'Message is required' });
    }

    // Get user webhook
    const users = await executeQuery(
      'SELECT n8n_webhook_url, institute_name FROM users WHERE id = ?',
      [userId]
    );
    const user = users[0];
    if (!user || !user.n8n_webhook_url) {
      return res.status(400).json({ 
        error: 'WhatsApp integration not configured. Please set up your webhook URL in settings.' 
      });
    }

    // Get student details
    const placeholders = student_ids.map(() => '?').join(',');
    const students = await executeQuery(
      `SELECT student_id, name, parent_name, whatsapp_number, grade, batch, total_fee, fee_paid
       FROM student_data 
       WHERE user_id = ? AND student_id IN (${placeholders})
       ORDER BY name`,
      [userId, ...student_ids]
    );

    if (!students || students.length === 0) {
      return res.status(400).json({ error: 'No matching students found' });
    }

    const payload = {
      user_id: userId,
      message_type: 'custom_notification',
      title: String(title),
      message: String(message),
      notification_type: type,
      institute_name: user.institute_name,
      students: students.map(s => ({
        student_id: s.student_id,
        name: s.name,
        parent_name: s.parent_name,
        whatsapp_number: s.whatsapp_number,
        fee_paid: s.fee_paid,
        total_fee: s.total_fee,
        grade: s.grade,
        batch: s.batch
      })),
      total_students: students.length,
      timestamp: new Date().toISOString()
    };

    try {
      await axios.post(user.n8n_webhook_url, payload, {
        timeout: 10000,
        headers: { 'Content-Type': 'application/json' }
      });

      return res.json({
        success: true,
        message: `Notifications sent to ${students.length} students`,
        total_students: students.length
      });
    } catch (err) {
      console.error('n8n webhook error:', err.message);
      return res.status(500).json({ error: 'Failed to send notifications. Please check your webhook configuration.' });
    }
  } catch (error) {
    console.error('Send notifications error:', error);
    return res.status(500).json({ error: 'Failed to send notifications' });
  }
});

// GET /api/notifications/fee-status - Get fee status for students
router.get('/fee-status', async (req, res) => {
  try {
    const userId = req.user.userId;
    const { grade, batch } = req.query;
    
    let query = `
      SELECT student_id, name, parent_name, grade, batch, total_fee, fee_paid,
             (total_fee - fee_paid) as remaining_fee
      FROM student_data 
      WHERE user_id = ?
    `;
    const params = [userId];
    
    if (grade) {
      query += ` AND grade = ?`;
      params.push(grade);
    }
    
    if (batch) {
      query += ` AND batch = ?`;
      params.push(batch);
    }
    
    query += ` ORDER BY remaining_fee DESC, name`;
    
    const students = await executeQuery(query, params);
    
    // Calculate summary
    const summary = {
      total_students: students.length,
      students_with_pending_fees: students.filter(s => s.remaining_fee > 0).length,
      total_pending_amount: students.reduce((sum, s) => sum + parseFloat(s.remaining_fee), 0),
      total_fee_collected: students.reduce((sum, s) => sum + parseFloat(s.fee_paid), 0),
      total_fee_due: students.reduce((sum, s) => sum + parseFloat(s.total_fee), 0)
    };
    
    res.json({
      success: true,
      students,
      summary
    });
    
  } catch (error) {
    console.error('Fee status error:', error);
    res.status(500).json({ error: 'Failed to fetch fee status' });
  }
});

// GET /api/notifications/fee-defaulters - Get students with highest pending fees
router.get('/fee-defaulters', async (req, res) => {
  try {
    const userId = req.user.userId;
    const { limit = 10, min_amount = 0 } = req.query;
    
    const defaulters = await executeQuery(
      `SELECT student_id, name, parent_name, grade, batch, whatsapp_number,
              total_fee, fee_paid, (total_fee - fee_paid) as remaining_fee
       FROM student_data 
       WHERE user_id = ? AND (total_fee - fee_paid) >= ?
       ORDER BY (total_fee - fee_paid) DESC
       LIMIT ?`,
      [userId, parseFloat(min_amount), parseInt(limit)]
    );
    
    res.json({
      success: true,
      defaulters,
      count: defaulters.length
    });
    
  } catch (error) {
    console.error('Fee defaulters error:', error);
    res.status(500).json({ error: 'Failed to fetch fee defaulters' });
  }
});

module.exports = router;
