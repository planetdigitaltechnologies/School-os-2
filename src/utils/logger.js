'use strict';
require('dotenv').config();
const fs = require('fs');
const path = require('path');

const logDir = process.env.LOG_PATH || './logs';
if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });

const levels = { error: 0, warn: 1, info: 2, debug: 3 };
const colors = { error: '\x1b[31m', warn: '\x1b[33m', info: '\x1b[36m', debug: '\x1b[90m', reset: '\x1b[0m' };
const currentLevel = levels[process.env.LOG_LEVEL || 'info'] ?? 2;

function fmt(level, msg, ...args) {
  const ts = new Date().toISOString();
  const extra = args.length ? ' ' + args.map(a => typeof a === 'object' ? JSON.stringify(a) : a).join(' ') : '';
  return `[${ts}] [${level.toUpperCase()}] ${msg}${extra}`;
}

function write(level, msg, ...args) {
  if (levels[level] > currentLevel) return;
  const line = fmt(level, msg, ...args);
  // Console with color
  process.stdout.write(`${colors[level]}${line}${colors.reset}\n`);
  // File (no color codes)
  const file = path.join(logDir, level === 'error' ? 'error.log' : 'combined.log');
  fs.appendFileSync(file, line + '\n');
}

const logger = {
  error: (m, ...a) => write('error', m, ...a),
  warn:  (m, ...a) => write('warn',  m, ...a),
  info:  (m, ...a) => write('info',  m, ...a),
  debug: (m, ...a) => write('debug', m, ...a),
  // Express morgan-style stream
  stream: { write: (msg) => write('info', msg.trim()) }
};

module.exports = logger;
