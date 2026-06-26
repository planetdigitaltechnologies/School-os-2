'use strict';
// ╔══════════════════════════════════════════════════════════════╗
// ║        SCHOOL OS KENYA — Production Express Server           ║
// ║        PostgreSQL | JWT Auth | RBAC | Rate Limiting          ║
// ╚══════════════════════════════════════════════════════════════╝

require('dotenv').config();
const http    = require('http');
const path    = require('path');
const fs      = require('fs');
const express = require('express');
const cors    = require('cors');
const helmet  = require('helmet');

const { connect, query } = require('./db/pool');
const { migrate }        = require('./db/migrate');
const logger             = require('./utils/logger');
const { rateLimit }      = require('./middleware/auth');

// ── Routes ────────────────────────────────────────────────────
const authRoute       = require('./routes/auth');
const studentsRoute   = require('./routes/students');
const feesRoute       = require('./routes/fees');
const attendanceRoute = require('./routes/attendance');
const assessRoute     = require('./routes/assessments');
const hrRoute         = require('./routes/hr');
const commsRoute      = require('./routes/communication');
const academicRoute   = require('./routes/academic');
const aiRoute         = require('./routes/ai');

// ── Ensure critical dirs exist ────────────────────────────────
['uploads','logs','data','backups'].forEach(d => {
  const p = path.join(process.cwd(), d);
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
});

const app  = express();
const PORT = parseInt(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

// ════════════════════════════════════════════════════════════
// SECURITY MIDDLEWARE
// ════════════════════════════════════════════════════════════
app.set('trust proxy', 1);

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc:  ["'self'"],
      scriptSrc:   ["'self'", "'unsafe-inline'", 'cdnjs.cloudflare.com'],
      styleSrc:    ["'self'", "'unsafe-inline'", 'fonts.googleapis.com'],
      fontSrc:     ["'self'", 'fonts.gstatic.com'],
      imgSrc:      ["'self'", 'data:', 'blob:'],
      connectSrc:  ["'self'", 'https://api.anthropic.com', 'https://api.safaricom.co.ke', 'https://sandbox.safaricom.co.ke'],
      workerSrc:   ["'self'", 'blob:'],
    },
  },
  crossOriginEmbedderPolicy: false,
}));

app.use(cors({
  origin: process.env.NODE_ENV === 'production'
    ? [process.env.APP_URL, /\.schoolos\.co\.ke$/]
    : true,
  credentials: true,
  methods: ['GET','POST','PUT','PATCH','DELETE','OPTIONS'],
  allowedHeaders: ['Content-Type','Authorization'],
}));

// ── Global rate limit ─────────────────────────────────────────
app.use('/api/', rateLimit(parseInt(process.env.RATE_LIMIT_MAX) || 200));

// ── Body parsers ──────────────────────────────────────────────
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));

// ── Request logger ────────────────────────────────────────────
app.use((req, res, next) => {
  if (req.path.startsWith('/api/') && !req.path.includes('/mpesa/callback')) {
    logger.debug(`${req.method} ${req.path} — ${req.ip}`);
  }
  next();
});

// ── Static PWA frontend ───────────────────────────────────────
app.use(express.static(path.join(__dirname, '../public'), {
  maxAge: process.env.NODE_ENV === 'production' ? '1d' : 0,
  etag: true,
}));

// ════════════════════════════════════════════════════════════
// API ROUTES
// ════════════════════════════════════════════════════════════
app.use('/api/auth',           authRoute);
app.use('/api/students',       studentsRoute);
app.use('/api/fees',           feesRoute);
app.use('/api/attendance',     attendanceRoute);
app.use('/api/assessments',    assessRoute);
app.use('/api/hr',             hrRoute);
app.use('/api/communications', commsRoute);
app.use('/api/ai',             aiRoute);

// Academic, inventory, transport, analytics, settings — all in one router
app.use('/api',                academicRoute);

// ── Health check ──────────────────────────────────────────────
app.get('/api/health', async (req, res) => {
  const { healthCheck } = require('./db/pool');
  const db = await healthCheck();
  const memMB = Math.round(process.memoryUsage().heapUsed / 1024 / 1024);
  res.json({
    status:  db.ok ? 'healthy' : 'degraded',
    version: require('../package.json').version,
    env:     process.env.NODE_ENV,
    db:      db.ok ? 'connected' : db.error,
    uptime:  Math.round(process.uptime()) + 's',
    memory:  memMB + ' MB',
    time:    new Date().toISOString(),
  });
});

// ── Catch-all → serve PWA (SPA routing) ──────────────────────
app.get('*', (req, res) => {
  const index = path.join(__dirname, '../public/index.html');
  if (fs.existsSync(index)) {
    res.sendFile(index);
  } else {
    res.json({
      name:    'School OS Kenya API',
      version: '1.0.0',
      message: 'API is running. Place your frontend build in /public/index.html',
      docs:    '/api/health',
    });
  }
});

// ── Global error handler ──────────────────────────────────────
app.use((err, req, res, next) => {
  logger.error(`Unhandled error: ${err.message}`, err.stack);
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, message: 'Invalid JSON in request body' });
  }
  res.status(500).json({ success: false, message: 'Internal server error' });
});

// ════════════════════════════════════════════════════════════
// DATABASE MIGRATION (auto on startup)
// ════════════════════════════════════════════════════════════
async function runMigrationIfNeeded() {
  try {
    // Check if schools table exists (migration already run)
    const { rows } = await query(`
      SELECT EXISTS (
        SELECT FROM information_schema.tables
        WHERE table_schema='public' AND table_name='schools'
      ) as exists`);
    if (!rows[0].exists) {
      logger.info('🔧 First boot: running database migration...');
      await migrate();
    } else {
      logger.info('✅ Database schema already exists — skipping migration');
    }
  } catch (e) {
    logger.error('Migration check failed:', e.message);
    throw e;
  }
}

// ════════════════════════════════════════════════════════════
// CRON JOBS
// ════════════════════════════════════════════════════════════
function startCronJobs() {
  try {
    const cron = require('node-cron');

    // Daily: mark overdue invoices
    cron.schedule('0 6 * * *', async () => {
      try {
        const { rowCount } = await query(
          `UPDATE invoices SET status='overdue' WHERE status='unpaid' AND due_date < CURRENT_DATE`
        );
        if (rowCount > 0) logger.info(`Cron: ${rowCount} invoices marked overdue`);
      } catch (e) { logger.error('Cron overdue invoices:', e.message); }
    });

    // Daily: cleanup expired refresh tokens
    cron.schedule('0 2 * * *', async () => {
      try {
        const { rowCount } = await query(
          `DELETE FROM refresh_tokens WHERE expires_at < NOW() OR revoked = TRUE`
        );
        logger.info(`Cron: ${rowCount} expired tokens cleaned up`);
      } catch (e) { logger.error('Cron token cleanup:', e.message); }
    });

    // Weekly: unlock locked accounts
    cron.schedule('0 0 * * 0', async () => {
      try {
        await query("UPDATE users SET login_attempts=0, locked_until=NULL WHERE locked_until < NOW()");
        logger.info('Cron: locked accounts cleanup done');
      } catch (e) { logger.error('Cron unlock accounts:', e.message); }
    });

    logger.info('✅ Cron jobs started');
  } catch (e) {
    logger.warn('node-cron not available — cron jobs disabled:', e.message);
  }
}

// ════════════════════════════════════════════════════════════
// GRACEFUL SHUTDOWN
// ════════════════════════════════════════════════════════════
function setupGracefulShutdown(server) {
  const shutdown = async (signal) => {
    logger.info(`${signal} received — shutting down gracefully...`);
    server.close(async () => {
      try {
        const { pool } = require('./db/pool');
        await pool.end();
        logger.info('✅ Database pool closed');
      } catch (e) { logger.error('Pool close error:', e.message); }
      process.exit(0);
    });
    setTimeout(() => { logger.error('Forced shutdown after timeout'); process.exit(1); }, 10000);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT',  () => shutdown('SIGINT'));
  process.on('uncaughtException',  (e) => { logger.error('Uncaught exception:', e.message, e.stack); });
  process.on('unhandledRejection', (r) => { logger.error('Unhandled rejection:', r); });
}

// ════════════════════════════════════════════════════════════
// START
// ════════════════════════════════════════════════════════════
async function start() {
  console.log('\n' + '═'.repeat(55));
  console.log('  🏫  SCHOOL OS KENYA — v1.0.0');
  console.log('  📦  PostgreSQL | Node.js | Express | PWA');
  console.log('═'.repeat(55));

  try {
    // 1. Connect to PostgreSQL
    await connect();

    // 2. Run migrations if first boot
    await runMigrationIfNeeded();

    // 3. Start HTTP server
    const server = http.createServer(app);
    server.listen(PORT, HOST, () => {
      logger.info(`✅ Server running → http://${HOST}:${PORT}`);
      logger.info(`   Health check  → http://localhost:${PORT}/api/health`);
      logger.info(`   Environment   → ${process.env.NODE_ENV || 'development'}`);
    });

    // 4. Start cron jobs
    startCronJobs();

    // 5. Graceful shutdown handlers
    setupGracefulShutdown(server);

  } catch (err) {
    logger.error('❌ Server failed to start:', err.message);
    if (err.message.includes('database') || err.message.includes('connect')) {
      logger.error('   → Check your PostgreSQL connection settings in .env');
      logger.error(`   → DB_HOST=${process.env.DB_HOST} DB_NAME=${process.env.DB_NAME} DB_USER=${process.env.DB_USER}`);
    }
    process.exit(1);
  }
}

start();

module.exports = app; // for testing
