const express = require('express');
const bcrypt = require('bcrypt');
const { db } = require('../db/database');
const { setSessionCookie, clearSessionCookie, requireAuth } = require('../middleware/auth');

const router = express.Router();
const SALT_ROUNDS = 10;

function isValidEmail(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

router.post('/register', async (req, res) => {
  try {
    const fullName = typeof req.body.full_name === 'string' ? req.body.full_name.trim() : '';
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';

    if (fullName.length < 2 || fullName.length > 80) {
      return res.status(400).json({ error: 'Full name must be between 2 and 80 characters.', field: 'full_name' });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Enter a valid email address.', field: 'email' });
    }
    if (password.length < 6 || password.length > 128) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.', field: 'password' });
    }

    const existing = db.prepare('SELECT user_id FROM Users WHERE email = ?').get(email);
    if (existing) {
      return res.status(400).json({ error: 'An account with this email already exists.', field: 'email' });
    }

    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
    const result = db
      .prepare('INSERT INTO Users (full_name, email, password_hash) VALUES (?, ?, ?)')
      .run(fullName, email, passwordHash);

    const user = db
      .prepare('SELECT user_id, full_name, email, created_at FROM Users WHERE user_id = ?')
      .get(result.lastInsertRowid);

    setSessionCookie(res, user);
    return res.status(201).json({ user });
  } catch (err) {
    console.error('[Auth Register]', err);
    return res.status(500).json({ error: 'Unable to create account right now.' });
  }
});

router.post('/login', async (req, res) => {
  try {
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';

    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Enter a valid email address.', field: 'email' });
    }
    if (!password) {
      return res.status(400).json({ error: 'Password is required.', field: 'password' });
    }

    const user = db
      .prepare('SELECT user_id, full_name, email, password_hash, created_at FROM Users WHERE email = ?')
      .get(email);

    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const safeUser = {
      user_id: user.user_id,
      full_name: user.full_name,
      email: user.email,
      created_at: user.created_at
    };

    setSessionCookie(res, safeUser);
    return res.status(200).json({ user: safeUser });
  } catch (err) {
    console.error('[Auth Login]', err);
    return res.status(500).json({ error: 'Authentication failed.' });
  }
});

router.post('/logout', (_req, res) => {
  clearSessionCookie(res);
  return res.status(200).json({ ok: true });
});

router.get('/me', requireAuth, (req, res) => {
  return res.status(200).json({ user: req.user });
});

module.exports = router;
