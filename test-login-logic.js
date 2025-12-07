const bcrypt = require('bcryptjs');
const { executeQuery } = require('./config/database');

async function testLoginLogic() {
  try {
    const email = 'admin@test.com';
    const password = 'password123';
    
    console.log('Testing login for:', email);
    
    // Get user from database
    const users = await executeQuery(
      'SELECT id, email, password_hash, institute_name, subscription_status FROM users WHERE email = ?',
      [email]
    );
    
    console.log('Query result:', users);
    console.log('Users found:', users.length);
    
    if (!users || users.length === 0) {
      console.log('❌ No user found');
      return;
    }
    
    const user = users[0];
    console.log('User found:', {
      id: user.id,
      email: user.email,
      password_hash: user.password_hash ? 'Hash exists' : 'No hash',
      institute_name: user.institute_name
    });
    
    // Verify password
    const isPasswordValid = await bcrypt.compare(password, user.password_hash);
    console.log('Password comparison result:', isPasswordValid);
    
    if (isPasswordValid) {
      console.log('✅ Login should work!');
    } else {
      console.log('❌ Password verification failed');
      console.log('Expected password:', password);
      console.log('Stored hash:', user.password_hash);
    }
    
  } catch (error) {
    console.error('Error:', error);
  }
}

testLoginLogic();
