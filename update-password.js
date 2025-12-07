const mysql = require('mysql2/promise');

async function updatePassword() {
  const connection = await mysql.createConnection({
    host: 'localhost',
    user: 'root',
    password: '@Pvp260903',
    database: 'attendance_saas'
  });

  const passwordHash = '$2a$10$SPBZkq7aaA4uYrsS6M4o1OanRBFQtyu7Yp0gS6BOQiWeliHRopr7C';
  
  try {
    await connection.execute(
      'UPDATE users SET password_hash = ? WHERE email = ?',
      [passwordHash, 'admin@test.com']
    );
    console.log('✅ Password updated successfully');
    
    // Verify the update
    const [rows] = await connection.execute(
      'SELECT email, password_hash FROM users WHERE email = ?',
      ['admin@test.com']
    );
    console.log('Updated user:', rows[0]);
    
  } catch (error) {
    console.error('Error:', error);
  } finally {
    await connection.end();
  }
}

updatePassword();

