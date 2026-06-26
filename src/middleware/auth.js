'use strict';
const { verifyAccessToken } = require('../utils/jwt');
const { query }  = require('../db/pool');
const { unauthorized, forbidden } = require('../utils/helpers');
const logger = require('../utils/logger');

// ── Verify JWT access token ───────────────────────────────────
async function authenticate(req, res, next) {
  try {
    const auth = req.headers.authorization;
    if (!auth || !auth.startsWith('Bearer ')) {
      return unauthorized(res, 'No token provided');
    }
    const token = auth.slice(7);
    const payload = verifyAccessToken(token);

    // Fetch fresh user from DB on every request (detects deactivation/role changes)
    const { rows } = await query(
      'SELECT id, school_id, name, email, role, is_active, must_change_pw FROM users WHERE id = $1',
      [payload.userId]
    );
    if (!rows.length || !rows[0].is_active) {
      return unauthorized(res, 'Account not found or deactivated');
    }

    req.user     = rows[0];
    req.schoolId = rows[0].school_id;
    next();
  } catch (err) {
    if (err.message === 'Token expired') return unauthorized(res, 'Session expired — please log in again');
    return unauthorized(res, 'Invalid token');
  }
}

// ── RBAC: role-based access ───────────────────────────────────
function authorize(...roles) {
  return (req, res, next) => {
    if (!req.user) return unauthorized(res);
    if (!roles.includes(req.user.role)) {
      logger.warn(`RBAC denied: user ${req.user.email} [${req.user.role}] tried to access route requiring [${roles.join(',')}]`);
      return forbidden(res, `Access denied. Requires one of: ${roles.join(', ')}`);
    }
    next();
  };
}

// ── Convenience role groups ───────────────────────────────────
const isAdmin        = authorize('admin', 'super_admin');
const isAdminOrPrin  = authorize('admin', 'super_admin', 'principal');
const isStaff        = authorize('admin', 'super_admin', 'principal', 'teacher', 'accountant');
const isAccountant   = authorize('admin', 'super_admin', 'accountant');
const isTeacher      = authorize('admin', 'super_admin', 'principal', 'teacher');
const isAny          = authorize('admin', 'super_admin', 'principal', 'teacher', 'accountant', 'parent', 'student');

// ── School isolation: prevent cross-school data access ────────
function sameSchool(req, res, next) {
  const paramSchoolId = req.params.schoolId;
  if (paramSchoolId && paramSchoolId !== req.schoolId && req.user.role !== 'super_admin') {
    return forbidden(res, 'You cannot access data from another school');
  }
  next();
}

// ── Rate limiter factory ──────────────────────────────────────
function rateLimit(maxReq, windowMs = 900000) {
  const store = new Map();
  return (req, res, next) => {
    const key = req.ip;
    const now = Date.now();
    const record = store.get(key) || { count: 0, reset: now + windowMs };
    if (now > record.reset) { record.count = 0; record.reset = now + windowMs; }
    record.count++;
    store.set(key, record);
    res.setHeader('X-RateLimit-Limit', maxReq);
    res.setHeader('X-RateLimit-Remaining', Math.max(0, maxReq - record.count));
    if (record.count > maxReq) {
      return res.status(429).json({ success: false, message: 'Too many requests. Please try again later.' });
    }
    next();
  };
}

module.exports = {
  authenticate, authorize, sameSchool,
  isAdmin, isAdminOrPrin, isStaff, isAccountant, isTeacher, isAny,
  rateLimit,
};
