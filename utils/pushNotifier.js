const { db } = require('../db/database');

const publicKey = process.env.VAPID_PUBLIC_KEY;
const privateKey = process.env.VAPID_PRIVATE_KEY;
let webPushPromise;

function loadWebPush() {
  if (!webPushPromise) {
    webPushPromise = import('web-push').then((webPush) => {
      webPush.setVapidDetails('mailto:admin@retroqr.io', publicKey, privateKey);
      return webPush;
    });
  }
  return webPushPromise;
}

async function sendPushToUser(userId, payload) {
  if (!publicKey || !privateKey) {
    console.error('[Web Push] VAPID keys are not configured.');
    return;
  }

  let webPush;
  try {
    webPush = await loadWebPush();
  } catch (err) {
    console.error('[Web Push] Failed to initialize web-push:', err);
    return;
  }

  let subscriptions;
  try {
    subscriptions = db
      .prepare('SELECT id, endpoint, keys_json FROM push_subscriptions WHERE user_id = ?')
      .all(userId);
  } catch (err) {
    console.error('[Web Push] Failed to load owner subscriptions:', err);
    return;
  }

  await Promise.all(
    subscriptions.map(async (row) => {
      try {
        await webPush.sendNotification(
          { endpoint: row.endpoint, keys: JSON.parse(row.keys_json) },
          JSON.stringify(payload),
          { urgency: 'high', TTL: 60 * 60 }
        );
      } catch (err) {
        if (err.statusCode === 404 || err.statusCode === 410) {
          try {
            db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(row.id);
          } catch (deleteError) {
            console.error(`[Web Push] Failed to remove expired subscription ${row.id}:`, deleteError);
          }
          return;
        }
        console.error(`[Web Push] Failed to notify subscription ${row.id}:`, err);
      }
    })
  );
}

module.exports = { sendPushToUser };
