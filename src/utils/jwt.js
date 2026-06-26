'use strict';
require('dotenv').config();
const crypto = require('crypto');

const JWT_SECRET         = process.env.JWT_SECRET         || 'dev-secret-change-in-prod';
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'dev-refresh-secret-change-in-prod';
const JWT_EXPIRES_IN     = process.env.JWT_EXPIRES_IN     || '15m';
const JWT_REFRESH_EXPIRES = process.env.JWT_REFRESH_EXPIRES_IN || '7d';

// ── Minimal JWT implementation (no external dep) ─────────────
function base64url(input) {
  return Buffer.from(input).toString('base64')
    .replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}
function base64urlDecode(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  return Buffer.from(str, 'base64').toString('utf8');
}

function parseExpiry(expiry) {
  const m = String(expiry).match(/^(\d+)(s|m|h|d)$/);
  if (!m) return 900; // default 15 min
  const n = parseInt(m[1]);
  return { s: n, m: n * 60, h: n * 3600, d: n * 86400 }[m[2]];
}

function sign(payload, secret, expiresIn) {
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const exp = Math.floor(Date.now() / 1000) + parseExpiry(expiresIn);
  const body = base64url(JSON.stringify({ ...payload, exp, iat: Math.floor(Date.now() / 1000) }));
  const sig = crypto.createHmac('sha256', secret)
    .update(`${header}.${body}`).digest('base64')
    .replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `${header}.${body}.${sig}`;
}

function verify(token, secret) {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Invalid token format');
  const [header, body, sig] = parts;
  const expected = crypto.createHmac('sha256', secret)
    .update(`${header}.${body}`).digest('base64')
    .replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    throw new Error('Invalid token signature');
  }
  const payload = JSON.parse(base64urlDecode(body));
  if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
    throw new Error('Token expired');
  }
  return payload;
}

// ── Public API ────────────────────────────────────────────────
function signAccessToken(payload) {
  return sign(payload, JWT_SECRET, JWT_EXPIRES_IN);
}

function signRefreshToken(payload) {
  return sign(payload, JWT_REFRESH_SECRET, JWT_REFRESH_EXPIRES);
}

function verifyAccessToken(token) {
  return verify(token, JWT_SECRET);
}

function verifyRefreshToken(token) {
  return verify(token, JWT_REFRESH_SECRET);
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function getRefreshExpiry() {
  return new Date(Date.now() + parseExpiry(JWT_REFRESH_EXPIRES) * 1000).toISOString();
}

module.exports = {
  signAccessToken, signRefreshToken,
  verifyAccessToken, verifyRefreshToken,
  hashToken, getRefreshExpiry
};
