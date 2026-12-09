const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const { UPLOADS_ROOT, startCleanupScheduler } = require('./db/database');
const { requireAuth } = require('./middleware/auth');

const authRoutes = require('./routes/auth');
const vehicleRoutes = require('./routes/vehicles');
const alertRoutes = require('./routes/alerts');
const vaultRoutes = require('./routes/vault');
const publicRoutes = require('./routes/public');
const pushRoutes = require('./routes/push');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Serve GSAP locally so 60fps animations work offline without CDN dependency
app.get('/vendor/gsap.min.js', (_req, res) => {
  res.sendFile(path.join(__dirname, 'node_modules', 'gsap', 'dist', 'gsap.min.js'));
});

// Serve temporary alert photos and voice drops (vault documents are strictly served via PIN-checked route)
app.use('/uploads/alerts', express.static(path.join(UPLOADS_ROOT, 'alerts')));

// Serve frontend assets
app.use(express.static(path.join(__dirname, 'public')));

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/vehicles', vehicleRoutes);
app.use('/api/alerts', alertRoutes);
app.use('/api/vault', vaultRoutes);
app.use('/api/push', pushRoutes);
app.use('/api/public', publicRoutes);

// Health check
app.get('/api/health', (_req, res) => {
  res.status(200).json({ status: 'ok', version: '4.0.0' });
});

// Page Routes
app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/dashboard', requireAuth, (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
});

app.get('/print/:vehicle_uuid', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'print.html'));
});

app.get('/v/:vehicle_uuid', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'scan.html'));
});

app.get('/v/:vehicle_uuid/vault', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'vault.html'));
});

// API 404 handler
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Global error handler
app.use((err, _req, res, _next) => {
  console.error('[Server Error]', err);
  res.status(err.status || 500).json({ error: err.message || 'Internal server error.' });
});

if (require.main === module) {
  startCleanupScheduler();
  app.listen(PORT, () => {
    console.log(`Smart Vehicle QR Alert & Emergency System v4.0 running on http://localhost:${PORT}`);
  });
}

module.exports = app;
