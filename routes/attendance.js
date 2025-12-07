const express = require('express');
const axios = require('axios');
const { executeQuery, pool } = require('../config/database');
const { authenticateUser, checkSubscription } = require('../middleware/auth');
const { validateBulkAttendance, validateReportQuery } = require('../middleware/validation');

const router = express.Router();

// Apply authentication and subscription check to all routes
router.use(authenticateUser);
router.use(checkSubscription);

// POST /api/attendance/bulk-mark - Mark attendance for multiple students
router.post('/bulk-mark', validateBulkAttendance, async (req, res) => {
  const connection = await pool.getConnection();
  let transactionStarted = false;

  try {
    await connection.beginTransaction();
    transactionStarted = true;

    const userId = req.user.userId;
    const { date, grade, batch, students } = req.body;
    
    // Validate that all students exist and belong to the user
    const studentIds = students.map(s => s.student_id);
    const [existingStudents] = await connection.execute(
      `SELECT student_id FROM student_data 
       WHERE user_id = ? AND student_id IN (${studentIds.map(() => '?').join(',')})`,
      [userId, ...studentIds]
    );
    
    if (existingStudents.length !== studentIds.length) {
      await connection.rollback();
      return res.status(400).json({ error: 'Some students not found or do not belong to you' });
    }
    
    // Prepare attendance records for bulk insert
    const attendanceRecords = students.map(student => [
      userId,
      student.student_id,
      date,
      student.status
    ]);
    
    // Bulk insert attendance records (using INSERT ... ON DUPLICATE KEY UPDATE)
    const insertQuery = `
      INSERT INTO attendance (user_id, student_id, date, status) 
      VALUES ${attendanceRecords.map(() => '(?, ?, ?, ?)').join(', ')}
      ON DUPLICATE KEY UPDATE status = VALUES(status)
    `;
    
    const flatRecords = attendanceRecords.flat();
    await connection.execute(insertQuery, flatRecords);

    // Commit transaction for DB writes before any external calls
    await connection.commit();
    transactionStarted = false;
    
    // Get user's n8n webhook URL (outside transaction, use connection pool)
    const users = await executeQuery(
      'SELECT n8n_webhook_url, institute_name FROM users WHERE id = ?',
      [userId]
    );
    
    const user = Array.isArray(users) && users.length > 0 ? users[0] : null;
    
    // If webhook is configured, send data to n8n
    if (user && user.n8n_webhook_url) {
      try {
        // Get student details for webhook
        const studentDetails = await executeQuery(
          `SELECT student_id, name, parent_name, whatsapp_number 
           FROM student_data 
           WHERE user_id = ? AND student_id IN (${studentIds.map(() => '?').join(',')})`,
          [userId, ...studentIds]
        );
        
        // Create student details map for quick lookup
        const studentMap = {};
        if (Array.isArray(studentDetails)) {
          studentDetails.forEach(student => {
            if (student && student.student_id) {
              studentMap[student.student_id] = student;
            }
          });
        }
        
        // Prepare webhook payload - exact format required by n8n
        const webhookPayload = {
          user_id: userId,
          date,
          grade,
          batch,
          students: students.map(student => ({
            student_id: student.student_id,
            status: student.status,
            name: studentMap[student.student_id]?.name || null,
            parent_name: studentMap[student.student_id]?.parent_name || null,
            whatsapp_number: studentMap[student.student_id]?.whatsapp_number || null
          })),
          message_type: 'bulk_attendance',
          institute_name: user?.institute_name || null,
          timestamp: new Date().toISOString()
        };
        
        // Send to n8n webhook (don't wait for response to avoid blocking)
        axios.post(user.n8n_webhook_url, webhookPayload, {
          timeout: 5000,
          headers: {
            'Content-Type': 'application/json'
          }
        }).catch(error => {
          console.error('n8n webhook error:', error.message);
          // Don't fail the request if webhook fails
        });
        
      } catch (webhookError) {
        console.error('Webhook preparation error:', webhookError);
        // Don't fail the request if webhook fails
      }
    }
    
    res.json({
      success: true,
      message: `Attendance marked for ${students.length} students`,
      date,
      grade,
      batch,
      total_students: students.length
    });
    
  } catch (error) {
    console.error('Bulk attendance error:', error);
    if (transactionStarted) {
      try { await connection.rollback(); } catch (e) { /* ignore */ }
    }
    res.status(500).json({ error: 'Failed to mark attendance' });
  } finally {
    connection.release();
  }
});

// GET /api/attendance/report - Get attendance report
router.get('/report', validateReportQuery, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { start_date, end_date, grade, batch, student_id } = req.query;
    
    let query = `
      SELECT a.student_id, a.date, a.status, s.name, s.parent_name, s.grade, s.batch
      FROM attendance a
      JOIN student_data s ON a.student_id = s.student_id AND a.user_id = s.user_id
      WHERE a.user_id = ?
    `;
    const params = [userId];
    
    // Add filters
    if (start_date) {
      query += ` AND a.date >= ?`;
      params.push(start_date);
    }
    
    if (end_date) {
      query += ` AND a.date <= ?`;
      params.push(end_date);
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
      query += ` AND a.student_id = ?`;
      params.push(student_id);
    }
    
    query += ` ORDER BY a.date DESC, s.name`;
    
    const attendanceRecords = await executeQuery(query, params);
    
    // Calculate summary statistics
    const summary = {
      total_records: attendanceRecords.length,
      present: attendanceRecords.filter(r => r.status === 'present').length,
      absent: attendanceRecords.filter(r => r.status === 'absent').length,
      late: attendanceRecords.filter(r => r.status === 'late').length,
      half_day: attendanceRecords.filter(r => r.status === 'half_day').length
    };
    
    res.json({
      success: true,
      attendance: attendanceRecords,
      summary,
      filters: {
        start_date,
        end_date,
        grade,
        batch,
        student_id
      }
    });
    
  } catch (error) {
    console.error('Attendance report error:', error);
    res.status(500).json({ error: 'Failed to fetch attendance report' });
  }
});

// GET /api/attendance/student/:student_id - Get attendance for specific student
router.get('/student/:student_id', validateReportQuery, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { student_id } = req.params;
    const { start_date, end_date } = req.query;
    
    // Verify student belongs to user
    const students = await executeQuery(
      'SELECT student_id FROM student_data WHERE user_id = ? AND student_id = ?',
      [userId, student_id]
    );
    
    if (!students || students.length === 0) {
      return res.status(404).json({ error: 'Student not found' });
    }
    
    let query = `
      SELECT a.date, a.status, s.name, s.grade, s.batch
      FROM attendance a
      JOIN student_data s ON a.student_id = s.student_id AND a.user_id = s.user_id
      WHERE a.user_id = ? AND a.student_id = ?
    `;
    const params = [userId, student_id];
    
    if (start_date) {
      query += ` AND a.date >= ?`;
      params.push(start_date);
    }
    
    if (end_date) {
      query += ` AND a.date <= ?`;
      params.push(end_date);
    }
    
    query += ` ORDER BY a.date DESC`;
    
    const attendanceRecords = await executeQuery(query, params);
    
    // Calculate attendance percentage
    const totalDays = attendanceRecords.length;
    const presentDays = attendanceRecords.filter(r => r.status === 'present').length;
    const attendancePercentage = totalDays > 0 ? (presentDays / totalDays) * 100 : 0;
    
    res.json({
      success: true,
      student_id,
      attendance: attendanceRecords,
      summary: {
        total_days: totalDays,
        present_days: presentDays,
        attendance_percentage: Math.round(attendancePercentage * 100) / 100
      }
    });
    
  } catch (error) {
    console.error('Student attendance error:', error);
    res.status(500).json({ error: 'Failed to fetch student attendance' });
  }
});

// GET /api/attendance/today - Get today's attendance status
router.get('/today', async (req, res) => {
  try {
    const userId = req.user.userId;
    const today = new Date().toISOString().split('T')[0];
    
    const todayAttendance = await executeQuery(
      `SELECT a.student_id, a.status, s.name, s.grade, s.batch
       FROM attendance a
       JOIN student_data s ON a.student_id = s.student_id AND a.user_id = s.user_id
       WHERE a.user_id = ? AND a.date = ?
       ORDER BY s.name`,
      [userId, today]
    );
    
    res.json({
      success: true,
      date: today,
      attendance: todayAttendance,
      total_marked: todayAttendance.length
    });
    
  } catch (error) {
    console.error('Today attendance error:', error);
    res.status(500).json({ error: 'Failed to fetch today\'s attendance' });
  }
});

module.exports = router;
