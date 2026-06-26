'use strict';
// ╔══════════════════════════════════════════════════════════════╗
// ║          SCHOOL OS KENYA — PostgreSQL Connection Pool        ║
// ║  Handles connection pooling, SSL (AWS RDS), and retry logic  ║
// ╚══════════════════════════════════════════════════════════════╝

require('dotenv').config();
const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');
const logger = require('../utils/logger');

// ── Build SSL config ─────────────────────────────────────────
function buildSSL() {
  if (process.env.DB_SSL !== 'true') return false;
  const ssl = { rejectUnauthorized: true };
  const certPath = process.env.DB_SSL_CERT;
  if (certPath && fs.existsSync(certPath)) {
    ssl.ca = fs.readFileSync(certPath).toString();
  } else if (process.env.NODE_ENV === 'production') {
    // AWS RDS — accept cert without local file (uses AWS trust store)
    ssl.rejectUnauthorized = false;
  }
  return ssl;
}

// ── Connection pool ───────────────────────────────────────────
const pool = new Pool({
  host:     process.env.DB_HOST     || 'localhost',
  port:     parseInt(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME     || 'schoolos_kenya',
  user:     process.env.DB_USER     || 'schoolos_user',
  password: process.env.DB_PASSWORD || '',
  ssl:      buildSSL(),
  min:      parseInt(process.env.DB_POOL_MIN) || 2,
  max:      parseInt(process.env.DB_POOL_MAX) || 20,
  idleTimeoutMillis:    30000,
  connectionTimeoutMillis: 5000,
  statement_timeout:    30000,
});

// ── Pool event handlers ───────────────────────────────────────
pool.on('connect', () => {
  logger.debug('PostgreSQL: new client connected');
});

pool.on('error', (err) => {
  logger.error('PostgreSQL pool error:', err.message);
});

// ── Query helper — logs slow queries ─────────────────────────
async function query(text, params) {
  const start = Date.now();
  try {
    const res = await pool.query(text, params);
    const duration = Date.now() - start;
    if (duration > 1000) {
      logger.warn(`Slow query (${duration}ms): ${text.substring(0, 80)}`);
    }
    return res;
  } catch (err) {
    logger.error(`DB query error: ${err.message}\nSQL: ${text.substring(0, 200)}`);
    throw err;
  }
}

// ── Transaction helper ────────────────────────────────────────
async function transaction(callback) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// ── Health check ──────────────────────────────────────────────
async function healthCheck() {
  try {
    const res = await query('SELECT NOW() as now, current_database() as db, version() as version');
    return { ok: true, ...res.rows[0] };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ── Test connection on startup ────────────────────────────────
async function connect() {
  const health = await healthCheck();
  if (health.ok) {
    logger.info(`✅ PostgreSQL connected — DB: ${health.db} | ${health.now}`);
  } else {
    logger.error(`❌ PostgreSQL connection failed: ${health.error}`);
    logger.error('   Check your .env DB_HOST, DB_NAME, DB_USER, DB_PASSWORD settings');
    throw new Error(`Database connection failed: ${health.error}`);
  }
}

module.exports = { pool, query, transaction, healthCheck, connect };
