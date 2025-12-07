const bcrypt = require('bcryptjs');
const { executeQuery } = require('./config/database');

async function testLogin() {
  try {
    const email = 'admin@test.com';
    const password = 'password123';
    
    // Get user from database
    const [users] = await executeQuery(
      'SELECT id, email, password_hash, institute_name, subscription_status FROM users WHERE email = ?',
      [email]
    );
    
    console.log('Users found:', users.length);
    if (users.length > 0) {
      const user = users[0];
      console.log('User email:', user.email);
      console.log('Stored hash:', user.password_hash);
      
      // Test password comparison
      const isPasswordValid = await bcrypt.compare(password, user.password_hash);
      console.log('Password valid:', isPasswordValid);
      
      if (isPasswordValid) {
        console.log('✅ Login should work!');
      } else {
        console.log('❌ Password verification failed');
      }
    } else {
      console.log('❌ No user found');
    }
  } catch (error) {
    console.error('Error:', error);
  }
}

testLogin();

