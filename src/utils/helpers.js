'use strict';
const { query } = require('../db/pool');
const { v4: uuidv4 } = require('uuid');

// ── Standard API response helpers ────────────────────────────
const ok = (res, data = {}, message = 'Success', status = 200) =>
  res.status(status).json({ success: true, message, data });

const created = (res, data = {}, message = 'Created') =>
  ok(res, data, message, 201);

const err = (res, message = 'Error', status = 400, errors = null) =>
  res.status(status).json({ success: false, message, ...(errors && { errors }) });

const notFound = (res, message = 'Not found') => err(res, message, 404);
const forbidden = (res, message = 'Access denied') => err(res, message, 403);
const serverErr = (res, message = 'Internal server error') => err(res, message, 500);
const unauthorized = (res, message = 'Unauthorized') => err(res, message, 401);

// ── Paginator ────────────────────────────────────────────────
function paginate(res, rows, total, page, limit) {
  return res.json({
    success: true,
    data: rows,
    pagination: {
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
      hasNext: page * limit < total,
      hasPrev: page > 1,
    }
  });
}

// ── Parse pagination params ───────────────────────────────────
function getPagination(req) {
  const page  = Math.max(1, parseInt(req.query.page)  || 1);
  const limit = Math.min(100, parseInt(req.query.limit) || 20);
  const offset = (page - 1) * limit;
  return { page, limit, offset };
}

// ── Input sanitizer ───────────────────────────────────────────
function sanitize(str) {
  if (typeof str !== 'string') return str;
  return str.trim().replace(/<script[^>]*>.*?<\/script>/gi, '').replace(/[<>]/g, '');
}

// ── Audit logger ─────────────────────────────────────────────
async function auditLog({ schoolId, userId, action, resource, resourceId, details, req }) {
  try {
    await query(
      `INSERT INTO audit_logs (id, school_id, user_id, action, resource, resource_id, details, ip_address, user_agent)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        uuidv4(), schoolId, userId, action, resource, resourceId,
        details ? JSON.stringify(details) : null,
        req?.ip || req?.headers?.['x-forwarded-for'] || null,
        req?.headers?.['user-agent'] || null
      ]
    );
  } catch (e) {
    // Never crash the app because audit failed — just log it
    require('./logger').warn('Audit log failed:', e.message);
  }
}

// ── Validate required fields ──────────────────────────────────
function validateRequired(body, fields) {
  const missing = fields.filter(f => !body[f] && body[f] !== 0);
  return missing.length ? missing : null;
}

// ── Kenyan phone normalizer (07xx → +2547xx) ──────────────────
function normalizePhone(phone) {
  if (!phone) return phone;
  const p = String(phone).replace(/\D/g, '');
  if (p.startsWith('254')) return '+' + p;
  if (p.startsWith('07') || p.startsWith('01')) return '+254' + p.slice(1);
  return '+254' + p;
}

// ── Generate admission number ─────────────────────────────────
async function generateAdmNo(schoolId, prefix = 'SCH') {
  const res = await query(
    'SELECT COUNT(*) as cnt FROM students WHERE school_id = $1', [schoolId]
  );
  const n = parseInt(res.rows[0].cnt) + 1;
  return `${prefix}/${new Date().getFullYear()}/${String(n).padStart(3, '0')}`;
}

// ── Generate receipt number ───────────────────────────────────
async function generateReceiptNo(schoolId) {
  const res = await query(
    'SELECT COUNT(*) as cnt FROM payments WHERE school_id = $1', [schoolId]
  );
  const n = parseInt(res.rows[0].cnt) + 1;
  return `RCP/${new Date().getFullYear()}/${String(n).padStart(5, '0')}`;
}

module.exports = {
  ok, created, err, notFound, forbidden, serverErr, unauthorized,
  paginate, getPagination, sanitize, auditLog,
  validateRequired, normalizePhone, generateAdmNo, generateReceiptNo
};
