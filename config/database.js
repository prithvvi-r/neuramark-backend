const mysql = require('mysql2/promise');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

// Database connection pool configuration
const poolConfig = {
  host: process.env.DB_HOST || 'localhost',
  port: process.env.DB_PORT || 3306,
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'attendance_saas',
  connectionLimit: 10,
  acquireTimeout: 60000,
  timeout: 60000,
  // Remove 'reconnect' - it's not a valid option in mysql2
  charset: 'utf8mb4',
  waitForConnections: true,
  queueLimit: 0,
  // Add these for better connection handling
  enableKeepAlive: true,
  keepAliveInitialDelay: 0
};

// Log database configuration (without password) for debugging
if (process.env.NODE_ENV !== 'production') {
  console.log('📋 Database Configuration:');
  console.log(`   Host: ${poolConfig.host}`);
  console.log(`   Port: ${poolConfig.port}`);
  console.log(`   User: ${poolConfig.user}`);
  console.log(`   Database: ${poolConfig.database}`);
  console.log(`   Password: ${poolConfig.password ? '***' + poolConfig.password.slice(-2) : '(not set)'}`);
}

// Create connection pool
const pool = mysql.createPool(poolConfig);

// Test database connection
const testConnection = async () => {
  try {
    const connection = await pool.getConnection();
    console.log('✅ Database connected successfully');
    console.log(`📊 Connected to database: ${poolConfig.database} on ${poolConfig.host}:${poolConfig.port}`);
    connection.release();
  } catch (error) {
    console.error('❌ Database connection failed:');
    console.error(`   Error Code: ${error.code}`);
    console.error(`   Error Message: ${error.message}`);
    console.error(`   Attempted connection to: ${poolConfig.host}:${poolConfig.port}`);
    console.error(`   Database: ${poolConfig.database}`);
    console.error(`   User: ${poolConfig.user}`);
    console.error('\n💡 Troubleshooting:');
    console.error('   1. Check if MySQL/RDS server is accessible');
    console.error('   2. Verify DB_HOST, DB_USER, DB_PASSWORD, DB_NAME in .env file');
    console.error('   3. Ensure the database exists');
    console.error('   4. Check security groups (for RDS)');
    console.error('   5. Check MySQL user permissions');
    process.exit(1);
  }
};

// Execute query with error handling
const executeQuery = async (query, params = []) => {
  try {
    const [rows] = await pool.execute(query, params);
    return rows;
  } catch (error) {
    console.error('Database query error:');
    console.error(`   SQL: ${query.substring(0, 100)}...`);
    console.error(`   Error Code: ${error.code}`);
    console.error(`   Error Message: ${error.message}`);
    if (error.code === 'ECONNREFUSED') {
      console.error('   ❌ Cannot connect to database server.');
    } else if (error.code === 'ER_ACCESS_DENIED_ERROR') {
      console.error('   ❌ Access denied. Check DB_USER and DB_PASSWORD.');
    } else if (error.code === 'ER_BAD_DB_ERROR') {
      console.error(`   ❌ Database '${poolConfig.database}' does not exist.`);
    }
    throw error;
  }
};

// Execute transaction
const executeTransaction = async (queries) => {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    
    const results = [];
    for (const { query, params } of queries) {
      const [rows] = await connection.execute(query, params);
      results.push(rows);
    }
    
    await connection.commit();
    return results;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

module.exports = {
  pool,
  executeQuery,
  executeTransaction,
  testConnection
};