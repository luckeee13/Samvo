'use strict';
// Gör ett konto till administratör (skapar det om det inte finns).
// Kör: node scripts/skapa-admin.js <e-post> <lösenord> [namn]
// Lösenordet sparas bara hashat i databasen, aldrig i någon fil.
const { get, run } = require('../src/db');
const auth = require('../src/auth');

(async () => {
  const [email, password, name = 'Admin'] = process.argv.slice(2);
  if (!email || !password || password.length < 8) {
    console.log('Användning: node scripts/skapa-admin.js <e-post> <lösenord minst 8 tecken> [namn]');
    process.exit(1);
  }
  const mail = email.trim().toLowerCase();
  const hash = await auth.hashPassword(password);
  const existing = get('SELECT id FROM users WHERE email = ?', mail);
  if (existing) {
    run('UPDATE users SET is_admin = 1, password_hash = ? WHERE id = ?', hash, existing.id);
    run('DELETE FROM sessions WHERE user_id = ?', existing.id);
    console.log(`${mail} är nu administratör. Lösenordet är uppdaterat och gamla inloggningar är utloggade.`);
  } else {
    run('INSERT INTO users (email, name, password_hash, created_at, is_admin) VALUES (?, ?, ?, ?, 1)', mail, name, hash, new Date().toISOString());
    console.log(`Administratörskontot ${mail} är skapat.`);
  }
})();
