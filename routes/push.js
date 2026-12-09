const express = require('express');
const { db } = require('../db/database');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.get('/vapid-public-key', (_req, res) => {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  if (!publicKey || !process.env.VAPID_PRIVATE_KEY) {
    return res.status(503).json({ error: 'Browser push is not configured on this server.' });
  }
  return res.status(200).json({ public_key: publicKey });
});

router.post('/subscribe', requireAuth, (req, res) => {
  const subscription = req.body;
  if (
    !subscription ||
    typeof subscription.endpoint !== 'string' ||
    !subscription.endpoint.startsWith('https://') ||
    !subscription.keys ||
    typeof subscription.keys.p256dh !== 'string' ||
    typeof subscription.keys.auth !== 'string'
  ) {
    return res.status(400).json({ error: 'A valid browser push subscription is required.' });
  }

  db.prepare(
    `INSERT INTO push_subscriptions (user_id, endpoint, keys_json)
     VALUES (?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET
       user_id = excluded.user_id,
       keys_json = excluded.keys_json`
  ).run(req.user.user_id, subscription.endpoint, JSON.stringify(subscription.keys));

  return res.status(201).json({ ok: true });
});

module.exports = router;
