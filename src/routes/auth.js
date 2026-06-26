'use strict';
const express  = require('express');
const bcrypt   = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const router   = express.Router();
const { query, transaction } = require('../db/pool');
const { signAccessToken, signRefreshToken, verifyRefreshToken, hashToken, getRefreshExpiry } = require('../utils/jwt');
const { ok, err, unauthorized, serverErr, auditLog, validateRequired } = require('../utils/helpers');
const { authenticate, rateLimit } = require('../middleware/auth');
const logger   = require('../utils/logger');

const authRateLimit = rateLimit(parseInt(process.env.AUTH_RATE_LIMIT_MAX) || 10);

// ── POST /api/auth/login ──────────────────────────────────────
router.post('/login', authRateLimit, async (req, res) => {
  const { email, password } = req.body;
  const missing = validateRequired(req.body, ['email', 'password']);
  if (missing) return err(res, `Missing required fields: ${missing.join(', ')}`);

  try {
    const { rows } = await query(
      'SELECT id, school_id, name, email, password_hash, role, is_active, must_change_pw, login_attempts, locked_until FROM users WHERE email = $1',
      [email.toLowerCase().trim()]
    );

    if (!rows.length) {
      // Timing-safe: still do hash compare to prevent timing attacks
      await bcrypt.compare(password, '$2a$12$invalidhashtopreventtimingattack00000000000');
      return unauthorized(res, 'Invalid email or password');
    }

    const user = rows[0];

    // Check account lockout
    if (user.locked_until && new Date(user.locked_until) > new Date()) {
      const minutes = Math.ceil((new Date(user.locked_until) - new Date()) / 60000);
      return err(res, `Account locked. Try again in ${minutes} minute(s)`, 423);
    }

    if (!user.is_active) return unauthorized(res, 'Account is deactivated. Contact school admin.');

    const valid = await bcrypt.compare(password, user.password_hash);

    if (!valid) {
      const attempts = user.login_attempts + 1;
      const lockUntil = attempts >= 5 ? new Date(Date.now() + 15 * 60000).toISOString() : null;
      await query(
        'UPDATE users SET login_attempts = $1, locked_until = $2 WHERE id = $3',
        [attempts, lockUntil, user.id]
      );
      if (lockUntil) return err(res, 'Too many failed attempts. Account locked for 15 minutes.', 423);
      return unauthorized(res, `Invalid email or password. ${5 - attempts} attempt(s) remaining.`);
    }

    // Success — reset attempts, update last_login
    await query(
      'UPDATE users SET login_attempts = 0, locked_until = NULL, last_login = NOW() WHERE id = $1',
      [user.id]
    );

    // Fetch school info
    const { rows: schoolRows } = await query(
      'SELECT id, name, code, plan, plan_expiry, logo_url, curriculum FROM schools WHERE id = $1',
      [user.school_id]
    );
    const school = schoolRows[0];

    // Generate tokens
    const tokenPayload = { userId: user.id, schoolId: user.school_id, role: user.role };
    const accessToken   = signAccessToken(tokenPayload);
    const refreshToken  = signRefreshToken(tokenPayload);
    const tokenHash     = hashToken(refreshToken);
    const expiresAt     = getRefreshExpiry();

    await query(
      'INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, ip_address, user_agent) VALUES ($1,$2,$3,$4,$5,$6)',
      [uuidv4(), user.id, tokenHash, expiresAt, req.ip, req.headers['user-agent']]
    );

    await auditLog({ schoolId: user.school_id, userId: user.id, action: 'LOGIN', resource: 'auth', req });

    logger.info(`Login: ${user.email} [${user.role}] from ${req.ip}`);

    return ok(res, {
      accessToken,
      refreshToken,
      user: { id: user.id, name: user.name, email: user.email, role: user.role, mustChangePw: user.must_change_pw },
      school,
    }, 'Login successful');

  } catch (e) {
    logger.error('Login error:', e.message);
    return serverErr(res, 'Login failed');
  }
});

// ── POST /api/auth/refresh ────────────────────────────────────
router.post('/refresh', async (req, res) => {
  const { refreshToken } = req.body;
  if (!refreshToken) return unauthorized(res, 'Refresh token required');
  try {
    const payload   = verifyRefreshToken(refreshToken);
    const tokenHash = hashToken(refreshToken);
    const { rows }  = await query(
      'SELECT id, user_id, expires_at, revoked FROM refresh_tokens WHERE token_hash = $1',
      [tokenHash]
    );
    if (!rows.length || rows[0].revoked || new Date(rows[0].expires_at) < new Date()) {
      return unauthorized(res, 'Invalid or expired refresh token');
    }
    const { rows: userRows } = await query(
      'SELECT id, school_id, role, is_active FROM users WHERE id = $1', [payload.userId]
    );
    if (!userRows.length || !userRows[0].is_active) return unauthorized(res, 'User not found');
    const user = userRows[0];
    const newAccess = signAccessToken({ userId: user.id, schoolId: user.school_id, role: user.role });
    return ok(res, { accessToken: newAccess }, 'Token refreshed');
  } catch (e) {
    return unauthorized(res, 'Invalid refresh token');
  }
});

// ── POST /api/auth/logout ─────────────────────────────────────
router.post('/logout', authenticate, async (req, res) => {
  const { refreshToken } = req.body;
  if (refreshToken) {
    const hash = hashToken(refreshToken);
    await query('UPDATE refresh_tokens SET revoked = TRUE WHERE token_hash = $1', [hash]);
  }
  await auditLog({ schoolId: req.schoolId, userId: req.user.id, action: 'LOGOUT', resource: 'auth', req });
  return ok(res, {}, 'Logged out successfully');
});

// ── POST /api/auth/change-password ────────────────────────────
router.post('/change-password', authenticate, async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword) return err(res, 'Both current and new password are required');
  if (newPassword.length < 8) return err(res, 'New password must be at least 8 characters');
  try {
    const { rows } = await query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
    const valid = await bcrypt.compare(currentPassword, rows[0].password_hash);
    if (!valid) return err(res, 'Current password is incorrect', 400);
    const hash = await bcrypt.hash(newPassword, parseInt(process.env.BCRYPT_ROUNDS) || 12);
    await query('UPDATE users SET password_hash = $1, must_change_pw = FALSE WHERE id = $2', [hash, req.user.id]);
    await auditLog({ schoolId: req.schoolId, userId: req.user.id, action: 'CHANGE_PASSWORD', resource: 'auth', req });
    return ok(res, {}, 'Password changed successfully');
  } catch (e) {
    return serverErr(res, 'Password change failed');
  }
});

// ── GET /api/auth/me ──────────────────────────────────────────
router.get('/me', authenticate, async (req, res) => {
  const { rows } = await query(
    `SELECT u.id, u.name, u.email, u.role, u.phone, u.avatar_url, u.last_login,
            s.id as school_id, s.name as school_name, s.logo_url, s.plan, s.curriculum
     FROM users u JOIN schools s ON s.id = u.school_id WHERE u.id = $1`,
    [req.user.id]
  );
  return ok(res, rows[0]);
});

module.exports = router;
