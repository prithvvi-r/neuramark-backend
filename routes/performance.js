const express = require('express');
const axios = require('axios');
const { executeQuery } = require('../config/database');
const { authenticateUser, checkSubscription } = require('../middleware/auth');
const { validatePerformance, validateReportQuery } = require('../middleware/validation');

const router = express.Router();

// Apply authentication and subscription check to all routes
router.use(authenticateUser);
router.use(checkSubscription);

// POST /api/performance/add - Add performance record
router.post('/add', validatePerformance, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { test_id, student_id, score, total_marks } = req.body;
    
    // Validate that student exists and belongs to the user
    const students = await executeQuery(
      'SELECT student_id, name, parent_name, whatsapp_number FROM student_data WHERE user_id = ? AND student_id = ?',
      [userId, student_id]
    );
    
    if (!students || students.length === 0) {
      return res.status(404).json({ error: 'Student not found' });
    }
    
    const student = students[0];
    
    // Check if performance record already exists
    const existingPerformance = await executeQuery(
      'SELECT id FROM performance WHERE user_id = ? AND test_id = ? AND student_id = ?',
      [userId, test_id, student_id]
    );
    
    if (existingPerformance && existingPerformance.length > 0) {
      return res.status(400).json({ error: 'Performance record already exists for this test and student' });
    }
    
    // Validate score doesn't exceed total marks
    if (parseFloat(score) > parseFloat(total_marks)) {
      return res.status(400).json({ error: 'Score cannot exceed total marks' });
    }
    
    // Insert performance record
    await executeQuery(
      'INSERT INTO performance (user_id, grade, batch, test_id, student_id, score, total_marks) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [userId, req.body.grade, req.body.batch, test_id, student_id, parseFloat(score), parseFloat(total_marks)]
    );
    
    
    // Get user's n8n webhook URL
    const users = await executeQuery(
      'SELECT n8n_webhook_url, institute_name FROM users WHERE id = ?',
      [userId]
    );
    
    const user = users[0];
    
    // If webhook is configured, send data to n8n
    if (user.n8n_webhook_url) {
      try {
        const percentage = (parseFloat(score) / parseFloat(total_marks)) * 100;
        
        const webhookPayload = {
          user_id: userId,
          test_id,
          student_id,
          student_name: student.name,
          parent_name: student.parent_name,
          whatsapp_number: student.whatsapp_number,
          score: parseFloat(score),
          total_marks: parseFloat(total_marks),
          percentage: Math.round(percentage * 100) / 100,
          message_type: 'performance',
          institute_name: user.institute_name,
          timestamp: new Date().toISOString()
        };
        
        // Send to n8n webhook (don't wait for response)
        axios.post(user.n8n_webhook_url, webhookPayload, {
          timeout: 5000,
          headers: {
            'Content-Type': 'application/json'
          }
        }).catch(error => {
          console.error('n8n webhook error:', error.message);
        });
        
      } catch (webhookError) {
        console.error('Webhook preparation error:', webhookError);
      }
    }
    
    res.status(201).json({
      success: true,
      message: 'Performance record added successfully',
      performance: {
        test_id,
        student_id,
        score: parseFloat(score),
        total_marks: parseFloat(total_marks),
        percentage: Math.round(((parseFloat(score) / parseFloat(total_marks)) * 100) * 100) / 100
      }
    });
    
  } catch (error) {
    console.error('Add performance error:', error);
    res.status(500).json({ error: 'Failed to add performance record' });
  }
});

// GET /api/performance/report - Get performance report
router.get('/report', validateReportQuery, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { test_id, student_id, grade, batch, start_date, end_date } = req.query;
    
    let query = `
      SELECT p.test_id, p.student_id, p.score, p.total_marks, p.percentage, p.created_at,
             s.name as student_name, s.grade, s.batch
      FROM performance p
      JOIN student_data s ON p.student_id = s.student_id AND p.user_id = s.user_id
      WHERE p.user_id = ?
    `;
    const params = [userId];
    
    // Add filters
    if (test_id) {
      query += ` AND p.test_id = ?`;
      params.push(test_id);
    }
    
    if (grade) {
      query += ` AND s.grade = ?`;
      params.push(grade);
    }
    
    if (batch) {
      query += ` AND s.batch = ?`;
      params.push(batch);
    }
    
    if (student_id) {
      query += ` AND p.student_id = ?`;
      params.push(student_id);
    }
    
    if (start_date) {
      query += ` AND DATE(p.created_at) >= ?`;
      params.push(start_date);
    }
    
    if (end_date) {
      query += ` AND DATE(p.created_at) <= ?`;
      params.push(end_date);
    }
    
    query += ` ORDER BY p.created_at DESC, p.percentage DESC`;
    
    const performanceRecords = await executeQuery(query, params);
    
    // Calculate summary statistics
    const summary = {
      total_records: performanceRecords.length,
      average_percentage: performanceRecords.length > 0 
        ? Math.round((performanceRecords.reduce((sum, record) => sum + parseFloat(record.percentage), 0) / performanceRecords.length) * 100) / 100 
        : 0,
      highest_percentage: performanceRecords.length > 0 
        ? Math.max(...performanceRecords.map(record => parseFloat(record.percentage))) 
        : 0,
      lowest_percentage: performanceRecords.length > 0 
        ? Math.min(...performanceRecords.map(record => parseFloat(record.percentage))) 
        : 0
    };
    
    // Group by test if no specific test_id filter
    const tests = {};
    if (!test_id) {
      performanceRecords.forEach(record => {
        if (!tests[record.test_id]) {
          tests[record.test_id] = {
            test_id: record.test_id,
            total_students: 0,
            average_percentage: 0,
            records: []
          };
        }
        tests[record.test_id].total_students++;
        tests[record.test_id].records.push(record);
      });
      
      // Calculate average for each test
      Object.values(tests).forEach(test => {
        test.average_percentage = Math.round(
          (test.records.reduce((sum, record) => sum + parseFloat(record.percentage), 0) / test.total_students) * 100
        ) / 100;
      });
    }
    
    res.json({
      success: true,
      performance: performanceRecords,
      summary,
      tests: Object.values(tests),
      filters: {
        test_id,
        grade,
        batch,
        student_id,
        start_date,
        end_date
      }
    });
    
  } catch (error) {
    console.error('Performance report error:', error);
    res.status(500).json({ error: 'Failed to fetch performance report' });
  }
});

// GET /api/performance/student/:student_id - Get performance for specific student
router.get('/student/:student_id', validateReportQuery, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { student_id } = req.params;
    const { start_date, end_date } = req.query;
    
    // Verify student belongs to user
    const students = await executeQuery(
      'SELECT student_id, name, grade, batch FROM student_data WHERE user_id = ? AND student_id = ?',
      [userId, student_id]
    );
    
    if (!students || students.length === 0) {
      return res.status(404).json({ error: 'Student not found' });
    }
    
    const student = students[0];
    
    let query = `
      SELECT test_id, score, total_marks, percentage, created_at
      FROM performance
      WHERE user_id = ? AND student_id = ?
    `;
    const params = [userId, student_id];
    
    if (start_date) {
      query += ` AND DATE(created_at) >= ?`;
      params.push(start_date);
    }
    
    if (end_date) {
      query += ` AND DATE(created_at) <= ?`;
      params.push(end_date);
    }
    
    query += ` ORDER BY created_at DESC`;
    
    const performanceRecords = await executeQuery(query, params);
    
    // Calculate summary statistics
    const summary = {
      total_tests: performanceRecords.length,
      average_percentage: performanceRecords.length > 0 
        ? Math.round((performanceRecords.reduce((sum, record) => sum + parseFloat(record.percentage), 0) / performanceRecords.length) * 100) / 100 
        : 0,
      highest_percentage: performanceRecords.length > 0 
        ? Math.max(...performanceRecords.map(record => parseFloat(record.percentage))) 
        : 0,
      lowest_percentage: performanceRecords.length > 0 
        ? Math.min(...performanceRecords.map(record => parseFloat(record.percentage))) 
        : 0
    };
    
    res.json({
      success: true,
      student: {
        student_id,
        name: student.name,
        grade: student.grade,
        batch: student.batch
      },
      performance: performanceRecords,
      summary
    });
    
  } catch (error) {
    console.error('Student performance error:', error);
    res.status(500).json({ error: 'Failed to fetch student performance' });
  }
});

// GET /api/performance/tests - Get all unique tests for the user
router.get('/tests', async (req, res) => {
  try {
    const userId = req.user.userId;
    
    const tests = await executeQuery(
      `SELECT DISTINCT test_id, COUNT(*) as student_count, AVG(percentage) as average_percentage
       FROM performance 
       WHERE user_id = ? 
       GROUP BY test_id 
       ORDER BY test_id`,
      [userId]
    );
    
    res.json({
      success: true,
      tests
    });
    
  } catch (error) {
    console.error('Get tests error:', error);
    res.status(500).json({ error: 'Failed to fetch tests' });
  }
});

// DELETE /api/performance/:test_id/:student_id - Delete specific performance record
router.delete('/:test_id/:student_id', async (req, res) => {
  try {
    const userId = req.user.userId;
    const { test_id, student_id } = req.params;
    
    // Check if performance record exists
    const existingPerformance = await executeQuery(
      'SELECT id FROM performance WHERE user_id = ? AND test_id = ? AND student_id = ?',
      [userId, test_id, student_id]
    );
    
    if (!existingPerformance || existingPerformance.length === 0) {
      return res.status(404).json({ error: 'Performance record not found' });
    }
    
    // Delete performance record
    await executeQuery(
      'DELETE FROM performance WHERE user_id = ? AND test_id = ? AND student_id = ?',
      [userId, test_id, student_id]
    );
    
    res.json({
      success: true,
      message: 'Performance record deleted successfully'
    });
    
  } catch (error) {
    console.error('Delete performance error:', error);
    res.status(500).json({ error: 'Failed to delete performance record' });
  }
});

// POST /api/performance/notify - Send score notification summary via n8n for a test/grade/batch
router.post('/notify', async (req, res) => {
  try {
    const userId = req.user.userId;
    const { grade, batch, test_id } = req.body;

    if (!grade || !batch || !test_id) {
      return res.status(400).json({ error: 'grade, batch, and test_id are required' });
    }

    // Get user's n8n webhook URL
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

    // Fetch all performance records with student and parent details
    const performanceRecords = await executeQuery(
      `SELECT 
        p.student_id,
        p.score,
        p.total_marks,
        p.percentage,
        s.name,
        s.parent_name,
        s.whatsapp_number
      FROM performance p
      JOIN student_data s ON p.student_id = s.student_id AND p.user_id = s.user_id
      WHERE p.user_id = ? 
        AND p.test_id = ?
        AND s.grade = ?
        AND s.batch = ?
      ORDER BY s.name`,
      [userId, test_id, grade, batch]
    );

    // Prepare webhook payload with all student performance data
    const payload = {
      user_id: userId,
      message_type: 'performance_broadcast',
      institute_name: user.institute_name,
      grade,
      batch,
      test_id,
      timestamp: new Date().toISOString(),
      students: performanceRecords.map(record => ({
        student_id: record.student_id,
        name: record.name || null,
        score: record.score,
        total_marks: record.total_marks,
        percentage: record.percentage,
        parent_name: record.parent_name || null,
        whatsapp_number: record.whatsapp_number || null
      }))
    };

    try {
      await axios.post(user.n8n_webhook_url, payload, {
        timeout: 10000,
        headers: { 'Content-Type': 'application/json' }
      });
      return res.json({ 
        success: true, 
        message: 'Score notification sent', 
        grade, 
        batch, 
        test_id,
        students_count: performanceRecords.length
      });
    } catch (err) {
      console.error('n8n webhook error:', err.message);
      return res.status(500).json({ error: 'Failed to send score notification. Please check your webhook configuration.' });
    }
  } catch (error) {
    console.error('Performance notify error:', error);
    return res.status(500).json({ error: 'Failed to send score notification' });
  }
});

module.exports = router;
