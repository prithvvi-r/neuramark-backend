const express = require('express');
const axios = require('axios');
const { executeQuery } = require('../config/database');
const { authenticateUser, checkSubscription } = require('../middleware/auth');
const { validateNotice } = require('../middleware/validation');

const router = express.Router();

// Apply authentication and subscription check to all routes
router.use(authenticateUser);
router.use(checkSubscription);

// GET /api/notices - Get all notices (alias for history)
router.get('/', async (req, res) => {
  try {
    const userId = req.user.userId;
    const { limit = 50, page = 1 } = req.query;
    
    const offset = (page - 1) * limit;
    
    const notices = await executeQuery(
      `SELECT id, grade, batch, notice_text, sent_to_count, created_at
       FROM notices 
       WHERE user_id = ? 
       ORDER BY created_at DESC
       LIMIT ${parseInt(limit)} OFFSET ${offset}`,
      [userId]
    );
    
    res.json({
      success: true,
      notices
    });
    
  } catch (error) {
    console.error('Get notices error:', error);
    res.status(500).json({ error: 'Failed to fetch notices' });
  }
});

// POST /api/notices - Send notice to all parents in grade/batch or selected students
router.post('/', validateNotice, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { grade, batch, notice_text, student_ids } = req.body;
    
    // Determine target students: either by explicit list or by grade/batch
    let students = [];
    if (Array.isArray(student_ids) && student_ids.length > 0) {
      const placeholders = student_ids.map(() => '?').join(',');
      students = await executeQuery(
        `SELECT student_id, name, parent_name, whatsapp_number, grade, batch
         FROM student_data 
         WHERE user_id = ? AND student_id IN (${placeholders})
         ORDER BY name`,
        [userId, ...student_ids]
      );
    } else {
      students = await executeQuery(
        `SELECT student_id, name, parent_name, whatsapp_number, grade, batch
         FROM student_data 
         WHERE user_id = ? AND grade = ? AND batch = ?
         ORDER BY name`,
        [userId, grade, batch]
      );
    }
    
    if (!students || students.length === 0) {
      return res.status(400).json({ 
        error: 'No students found in the specified grade and batch' 
      });
    }
    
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
    
    // Save notice to database
    // If targeted student_ids were provided, use first student's grade/batch (or nulls)
    const noticeGrade = grade || students[0]?.grade || null;
    const noticeBatch = batch || students[0]?.batch || null;

    const noticeResult = await executeQuery(
      'INSERT INTO notices (user_id, grade, batch, notice_text, sent_to_count) VALUES (?, ?, ?, ?, ?)',
      [userId, noticeGrade, noticeBatch, notice_text, students.length]
    );
    
    const noticeId = noticeResult.insertId;
    
    // Prepare webhook payload
    const webhookPayload = {
      user_id: userId,
      notice_id: noticeId,
      message_type: 'notice',
      grade,
      batch,
      notice_text,
      institute_name: user.institute_name,
      students: students.map(student => ({
        student_id: student.student_id,
        name: student.name,
        parent_name: student.parent_name,
        whatsapp_number: student.whatsapp_number
      })),
      sent_to_count: students.length,
      timestamp: new Date().toISOString()
    };
    
    // Send to n8n webhook
    try {
      await axios.post(user.n8n_webhook_url, webhookPayload, {
        timeout: 15000, // Longer timeout for bulk messages
        headers: {
          'Content-Type': 'application/json'
        }
      });
      
      res.json({
        success: true,
        message: `Notice sent to ${students.length} parents`,
        notice_id: noticeId,
        sent_to_count: students.length,
        grade,
        batch
      });
      
    } catch (webhookError) {
      console.error('n8n webhook error:', webhookError.message);
      
      // Update notice record to reflect failure
      await executeQuery(
        'UPDATE notices SET sent_to_count = 0 WHERE id = ?',
        [noticeId]
      );
      
      res.status(500).json({ 
        error: 'Failed to send notice. Please check your webhook configuration.' 
      });
    }
    
  } catch (error) {
    console.error('Send notice error:', error);
    res.status(500).json({ error: 'Failed to send notice' });
  }
});

// POST /api/notices/send - Send notice to all parents in grade/batch (alternative endpoint)
router.post('/send', validateNotice, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { grade, batch, notice_text } = req.body;
    
    // Get all students in the specified grade and batch
    const students = await executeQuery(
      `SELECT student_id, name, parent_name, whatsapp_number
       FROM student_data 
       WHERE user_id = ? AND grade = ? AND batch = ?
       ORDER BY name`,
      [userId, grade, batch]
    );
    
    if (!students || students.length === 0) {
      return res.status(400).json({ 
        error: 'No students found in the specified grade and batch' 
      });
    }
    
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
    
    // Save notice to database
    const noticeResult = await executeQuery(
      'INSERT INTO notices (user_id, grade, batch, notice_text, sent_to_count) VALUES (?, ?, ?, ?, ?)',
      [userId, grade, batch, notice_text, students.length]
    );
    
    const noticeId = noticeResult.insertId;
    
    // Prepare webhook payload
    const webhookPayload = {
      user_id: userId,
      notice_id: noticeId,
      message_type: 'notice',
      grade,
      batch,
      notice_text,
      institute_name: user.institute_name,
      students: students.map(student => ({
        student_id: student.student_id,
        name: student.name,
        parent_name: student.parent_name,
        whatsapp_number: student.whatsapp_number
      })),
      sent_to_count: students.length,
      timestamp: new Date().toISOString()
    };
    
    // Send to n8n webhook
    try {
      await axios.post(user.n8n_webhook_url, webhookPayload, {
        timeout: 15000, // Longer timeout for bulk messages
        headers: {
          'Content-Type': 'application/json'
        }
      });
      
      res.json({
        success: true,
        message: `Notice sent to ${students.length} parents`,
        notice_id: noticeId,
        sent_to_count: students.length,
        grade,
        batch
      });
      
    } catch (webhookError) {
      console.error('n8n webhook error:', webhookError.message);
      
      // Update notice record to reflect failure
      await executeQuery(
        'UPDATE notices SET sent_to_count = 0 WHERE id = ?',
        [noticeId]
      );
      
      res.status(500).json({ 
        error: 'Failed to send notice. Please check your webhook configuration.' 
      });
    }
    
  } catch (error) {
    console.error('Send notice error:', error);
    res.status(500).json({ error: 'Failed to send notice' });
  }
});

// GET /api/notices/history - Get recent notices sent by the user
router.get('/history', async (req, res) => {
  try {
    const userId = req.user.userId;
    const { limit = 10, page = 1 } = req.query;
    
    const offset = (page - 1) * limit;
    
    const notices = await executeQuery(
      `SELECT id, grade, batch, notice_text, sent_to_count, created_at
       FROM notices 
       WHERE user_id = ? 
       ORDER BY created_at DESC
       LIMIT ${parseInt(limit)} OFFSET ${offset}`,
      [userId]
    );
    
    // Get total count for pagination
    const countResult = await executeQuery(
      'SELECT COUNT(*) as total FROM notices WHERE user_id = ?',
      [userId]
    );
    
    const total = countResult[0].total;
    
    res.json({
      success: true,
      notices,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / limit)
      }
    });
    
  } catch (error) {
    console.error('Notice history error:', error);
    res.status(500).json({ error: 'Failed to fetch notice history' });
  }
});

// GET /api/notices/:id - Get specific notice details
router.get('/:id', async (req, res) => {
  try {
    const userId = req.user.userId;
    const { id } = req.params;
    
    const notices = await executeQuery(
      `SELECT id, grade, batch, notice_text, sent_to_count, created_at
       FROM notices 
       WHERE user_id = ? AND id = ?`,
      [userId, id]
    );
    
    if (!notices || notices.length === 0) {
      return res.status(404).json({ error: 'Notice not found' });
    }
    
    res.json({
      success: true,
      notice: notices[0]
    });
    
  } catch (error) {
    console.error('Get notice error:', error);
    res.status(500).json({ error: 'Failed to fetch notice' });
  }
});

// DELETE /api/notices/:id - Delete specific notice
router.delete('/:id', async (req, res) => {
  try {
    const userId = req.user.userId;
    const { id } = req.params;
    
    // Check if notice exists and belongs to user
    const notices = await executeQuery(
      'SELECT id FROM notices WHERE user_id = ? AND id = ?',
      [userId, id]
    );
    
    if (!notices || notices.length === 0) {
      return res.status(404).json({ error: 'Notice not found' });
    }
    
    // Delete notice
    await executeQuery(
      'DELETE FROM notices WHERE user_id = ? AND id = ?',
      [userId, id]
    );
    
    res.json({
      success: true,
      message: 'Notice deleted successfully'
    });
    
  } catch (error) {
    console.error('Delete notice error:', error);
    res.status(500).json({ error: 'Failed to delete notice' });
  }
});

// GET /api/notices/stats - Get notice statistics
router.get('/stats/overview', async (req, res) => {
  try {
    const userId = req.user.userId;
    
    // Get total notices sent
    const totalNotices = await executeQuery(
      'SELECT COUNT(*) as total FROM notices WHERE user_id = ?',
      [userId]
    );
    
    // Get total parents notified
    const totalNotified = await executeQuery(
      'SELECT SUM(sent_to_count) as total FROM notices WHERE user_id = ?',
      [userId]
    );
    
    // Get notices by grade
    const noticesByGrade = await executeQuery(
      `SELECT grade, COUNT(*) as count, SUM(sent_to_count) as total_notified
       FROM notices 
       WHERE user_id = ? 
       GROUP BY grade 
       ORDER BY count DESC`,
      [userId]
    );
    
    // Get recent activity (last 7 days)
    const recentActivity = await executeQuery(
      `SELECT DATE(created_at) as date, COUNT(*) as notices_sent, SUM(sent_to_count) as parents_notified
       FROM notices 
       WHERE user_id = ? AND created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
       GROUP BY DATE(created_at)
       ORDER BY date DESC`,
      [userId]
    );
    
    res.json({
      success: true,
      stats: {
        total_notices: totalNotices[0].total,
        total_parents_notified: totalNotified[0].total || 0,
        notices_by_grade: noticesByGrade,
        recent_activity: recentActivity
      }
    });
    
  } catch (error) {
    console.error('Notice stats error:', error);
    res.status(500).json({ error: 'Failed to fetch notice statistics' });
  }
});

module.exports = router;
