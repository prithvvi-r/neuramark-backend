const express = require('express');
const { executeQuery } = require('../config/database');
const { authenticateUser, checkSubscription } = require('../middleware/auth');
const { validateStudent, validateStudentId } = require('../middleware/validation');

const router = express.Router();

// Apply authentication and subscription check to all routes
router.use(authenticateUser);
router.use(checkSubscription);

// GET /api/classes - Get unique grades and batches for the user
router.get('/classes', async (req, res) => {
  try {
    const userId = req.user.userId;
    
    // Get unique grade and batch combinations
    const classes = await executeQuery(
      `SELECT DISTINCT grade, batch 
       FROM student_data 
       WHERE user_id = ? 
       ORDER BY grade, batch`,
      [userId]
    );
    
    // Organize data into the required format
    const grades = [...new Set(classes.map(c => c.grade))];
    const batches = {};
    
    classes.forEach(cls => {
      if (!batches[cls.grade]) {
        batches[cls.grade] = [];
      }
      if (!batches[cls.grade].includes(cls.batch)) {
        batches[cls.grade].push(cls.batch);
      }
    });
    
    res.json({
      success: true,
      grades,
      batches
    });
    
  } catch (error) {
    console.error('Get classes error:', error);
    res.status(500).json({ error: 'Failed to fetch classes' });
  }
});

// GET /api/students/by-class - Get students by grade and batch
router.get('/by-class', async (req, res) => {
  try {
    const userId = req.user.userId;
    const { grade, batch } = req.query;
    
    if (!grade || !batch) {
      return res.status(400).json({ error: 'Grade and batch are required' });
    }
    
    const students = await executeQuery(
      `SELECT student_id, name, parent_name, grade, batch, whatsapp_number, 
              total_fee, fee_paid, created_at
       FROM student_data 
       WHERE user_id = ? AND grade = ? AND batch = ?
       ORDER BY name`,
      [userId, grade, batch]
    );
    
    res.json({
      success: true,
      students
    });
    
  } catch (error) {
    console.error('Get students by class error:', error);
    res.status(500).json({ error: 'Failed to fetch students' });
  }
});

// GET /api/students - Get all students for the user
router.get('/', async (req, res) => {
  try {
    const userId = req.user.userId;
    console.log('Getting students for user:', userId);
    
    const { page = 1, limit = 100, search = '' } = req.query;
    
    const offset = (page - 1) * limit;
    
    let query = `
      SELECT student_id, name, parent_name, grade, batch, whatsapp_number, 
             total_fee, fee_paid, created_at
      FROM student_data 
      WHERE user_id = ?
    `;
    const params = [userId];
    
    // Add search functionality
    if (search) {
      query += ` AND (name LIKE ? OR student_id LIKE ? OR parent_name LIKE ?)`;
      const searchPattern = `%${search}%`;
      params.push(searchPattern, searchPattern, searchPattern);
    }
    
    query += ` ORDER BY name LIMIT ${parseInt(limit)} OFFSET ${parseInt(offset)}`;
    
    console.log('Executing query:', query);
    console.log('With params:', params);
    
    const students = await executeQuery(query, params);
    console.log('Students found:', students.length);
    
    // Get total count for pagination
    let countQuery = `SELECT COUNT(*) as total FROM student_data WHERE user_id = ?`;
    const countParams = [userId];
    
    if (search) {
      countQuery += ` AND (name LIKE ? OR student_id LIKE ? OR parent_name LIKE ?)`;
      const searchPattern = `%${search}%`;
      countParams.push(searchPattern, searchPattern, searchPattern);
    }
    
    const countResult = await executeQuery(countQuery, countParams);
    const total = countResult[0].total;
    
    console.log('Total students:', total);
    
    res.json({
      success: true,
      students,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / limit)
      }
    });
    
  } catch (error) {
    console.error('Get students error:', error);
    res.status(500).json({ error: 'Failed to fetch students' });
  }
});

// POST /api/students - Create new student
router.post('/', validateStudent, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { student_id, name, parent_name, grade, batch, whatsapp_number, total_fee, fee_paid } = req.body;
    
    // Check if student ID already exists for this user
    const existingStudents = await executeQuery(
      'SELECT id FROM student_data WHERE user_id = ? AND student_id = ?',
      [userId, student_id]
    );
    
    if (existingStudents && existingStudents.length > 0) {
      return res.status(400).json({ error: 'Student ID already exists' });
    }
    
    // Create new student
    await executeQuery(
      `INSERT INTO student_data 
       (user_id, student_id, name, parent_name, grade, batch, whatsapp_number, total_fee, fee_paid)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        userId,
        student_id,
        name,
        parent_name || null,
        grade,
        batch,
        whatsapp_number || null,
        total_fee || 0.00,
        fee_paid || 0.00
      ]
    );
    
    res.status(201).json({
      success: true,
      message: 'Student created successfully'
    });
    
  } catch (error) {
    console.error('Create student error:', error);
    res.status(500).json({ error: 'Failed to create student' });
  }
});

// PUT /api/students/:student_id - Update student
router.put('/:student_id', validateStudentId, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { student_id } = req.params;
    const { name, parent_name, grade, batch, whatsapp_number, total_fee, fee_paid } = req.body;
    
    // Check if student exists and belongs to user
    const existingStudents = await executeQuery(
      'SELECT id FROM student_data WHERE user_id = ? AND student_id = ?',
      [userId, student_id]
    );
    
    if (!existingStudents || existingStudents.length === 0) {
      return res.status(404).json({ error: 'Student not found' });
    }
    
    // Update student
    await executeQuery(
      `UPDATE student_data 
       SET name = ?, parent_name = ?, grade = ?, batch = ?, whatsapp_number = ?, 
           total_fee = ?, fee_paid = ?, updated_at = CURRENT_TIMESTAMP
       WHERE user_id = ? AND student_id = ?`,
      [name, parent_name || null, grade, batch, whatsapp_number || null, 
       total_fee || 0.00, fee_paid || 0.00, userId, student_id]
    );
    
    res.json({
      success: true,
      message: 'Student updated successfully'
    });
    
  } catch (error) {
    console.error('Update student error:', error);
    res.status(500).json({ error: 'Failed to update student' });
  }
});

// DELETE /api/students/:student_id - Delete student
router.delete('/:student_id', validateStudentId, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { student_id } = req.params;
    
    // Check if student exists and belongs to user
    const existingStudents = await executeQuery(
      'SELECT id FROM student_data WHERE user_id = ? AND student_id = ?',
      [userId, student_id]
    );
    
    if (!existingStudents || existingStudents.length === 0) {
      return res.status(404).json({ error: 'Student not found' });
    }
    
    // Delete student (attendance and performance will be deleted due to CASCADE)
    await executeQuery(
      'DELETE FROM student_data WHERE user_id = ? AND student_id = ?',
      [userId, student_id]
    );
    
    res.json({
      success: true,
      message: 'Student deleted successfully'
    });
    
  } catch (error) {
    console.error('Delete student error:', error);
    res.status(500).json({ error: 'Failed to delete student' });
  }
});

// GET /api/students/:student_id - Get specific student
router.get('/:student_id', validateStudentId, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { student_id } = req.params;
    
    const students = await executeQuery(
      `SELECT student_id, name, parent_name, grade, batch, whatsapp_number, 
              total_fee, fee_paid, created_at, updated_at
       FROM student_data 
       WHERE user_id = ? AND student_id = ?`,
      [userId, student_id]
    );
    
    if (!students || students.length === 0) {
      return res.status(404).json({ error: 'Student not found' });
    }
    
    res.json({
      success: true,
      student: students[0]
    });
    
  } catch (error) {
    console.error('Get student error:', error);
    res.status(500).json({ error: 'Failed to fetch student' });
  }
});

module.exports = router;
