const { body, param, query, validationResult } = require('express-validator');

// Handle validation errors
const handleValidationErrors = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      error: 'Validation failed',
      details: errors.array()
    });
  }
  next();
};

// Login validation
const validateLogin = [
  body('email')
    .isEmail()
    .normalizeEmail()
    .withMessage('Valid email is required'),
  body('password')
    .isLength({ min: 6 })
    .withMessage('Password must be at least 6 characters'),
  handleValidationErrors
];

// Signup validation
const validateSignup = [
  body('email')
    .isEmail()
    .normalizeEmail()
    .withMessage('Valid email is required'),
  body('password')
    .isLength({ min: 6 })
    .withMessage('Password must be at least 6 characters'),
  body('institute_name')
    .trim()
    .isLength({ min: 2, max: 255 })
    .withMessage('Institute name must be between 2 and 255 characters'),
  body('phone_number')
    .optional()
    .isMobilePhone('en-IN')
    .withMessage('Valid phone number is required'),
  handleValidationErrors
];

// Student validation
const validateStudent = [
  body('student_id')
    .trim()
    .isLength({ min: 1, max: 50 })
    .withMessage('Student ID is required and must be less than 50 characters'),
  body('name')
    .trim()
    .isLength({ min: 2, max: 255 })
    .withMessage('Name must be between 2 and 255 characters'),
  body('parent_name')
    .optional()
    .trim()
    .isLength({ max: 255 })
    .withMessage('Parent name must be less than 255 characters'),
  body('grade')
    .trim()
    .isLength({ min: 1, max: 20 })
    .withMessage('Grade is required and must be less than 20 characters'),
  body('batch')
    .trim()
    .isLength({ min: 1, max: 50 })
    .withMessage('Batch is required and must be less than 50 characters'),
  body('whatsapp_number')
    .optional()
    .isMobilePhone('en-IN')
    .withMessage('Valid WhatsApp number is required'),
  body('total_fee')
    .optional()
    .isDecimal()
    .withMessage('Total fee must be a valid decimal number'),
  body('fee_paid')
    .optional()
    .isDecimal()
    .withMessage('Fee paid must be a valid decimal number'),
  handleValidationErrors
];

// Attendance validation
const validateBulkAttendance = [
  body('date')
    .isISO8601()
    .withMessage('Valid date is required'),
  body('grade')
    .trim()
    .isLength({ min: 1, max: 20 })
    .withMessage('Grade is required'),
  body('batch')
    .trim()
    .isLength({ min: 1, max: 50 })
    .withMessage('Batch is required'),
  body('students')
    .isArray({ min: 1 })
    .withMessage('Students array is required and must not be empty'),
  body('students.*.student_id')
    .trim()
    .isLength({ min: 1, max: 50 })
    .withMessage('Student ID is required for each student'),
  body('students.*.status')
    .isIn(['present', 'absent', 'half_day', 'late'])
    .withMessage('Status must be present, absent, half_day, or late'),
  handleValidationErrors
];

// Performance validation
const validatePerformance = [
  body('test_id')
    .trim()
    .isLength({ min: 1, max: 50 })
    .withMessage('Test ID is required'),
  body('student_id')
    .trim()
    .isLength({ min: 1, max: 50 })
    .withMessage('Student ID is required'),
  body('score')
    .isDecimal()
    .withMessage('Score must be a valid decimal number'),
  body('total_marks')
    .isDecimal()
    .withMessage('Total marks must be a valid decimal number'),
  handleValidationErrors
];

// Webhook URL validation
const validateWebhookUrl = [
  body('webhook_url')
    .isURL()
    .withMessage('Valid webhook URL is required')
    .custom((value) => {
      // Basic validation for n8n webhook URL
      if (!value.includes('/webhook/')) {
        throw new Error('Invalid webhook URL format');
      }
      return true;
    }),
  handleValidationErrors
];

// Notice validation
// Accept either (grade AND batch) OR a non-empty student_ids array
const validateNotice = [
  body('notice_text')
    .trim()
    .isLength({ min: 10, max: 1000 })
    .withMessage('Notice text must be between 10 and 1000 characters'),
  
  // student_ids can be provided to target specific students
  body('student_ids')
    .optional()
    .isArray({ min: 1 })
    .withMessage('student_ids must be a non-empty array when provided'),
  
  // When student_ids is NOT provided, require grade and batch
  body('grade')
    .if(body('student_ids').not().exists())
    .trim()
    .isLength({ min: 1, max: 20 })
    .withMessage('Grade is required when student_ids is not provided'),
  body('batch')
    .if(body('student_ids').not().exists())
    .trim()
    .isLength({ min: 1, max: 50 })
    .withMessage('Batch is required when student_ids is not provided'),
  handleValidationErrors
];

// Fee notification validation
const validateFeeNotification = [
  body('grade')
    .trim()
    .isLength({ min: 1, max: 20 })
    .withMessage('Grade is required'),
  body('batch')
    .trim()
    .isLength({ min: 1, max: 50 })
    .withMessage('Batch is required'),
  handleValidationErrors
];

// Parameter validation
const validateStudentId = [
  param('student_id')
    .trim()
    .isLength({ min: 1, max: 50 })
    .withMessage('Valid student ID is required'),
  handleValidationErrors
];

// Query validation for reports
const validateReportQuery = [
  query('start_date')
    .optional()
    .isISO8601()
    .withMessage('Valid start date is required'),
  query('end_date')
    .optional()
    .isISO8601()
    .withMessage('Valid end date is required'),
  query('grade')
    .optional()
    .trim()
    .isLength({ max: 20 })
    .withMessage('Grade must be less than 20 characters'),
  query('batch')
    .optional()
    .trim()
    .isLength({ max: 50 })
    .withMessage('Batch must be less than 50 characters'),
  handleValidationErrors
];

module.exports = {
  validateLogin,
  validateSignup,
  validateStudent,
  validateBulkAttendance,
  validatePerformance,
  validateWebhookUrl,
  validateNotice,
  validateFeeNotification,
  validateStudentId,
  validateReportQuery,
  handleValidationErrors
};
