'use strict';
// ╔══════════════════════════════════════════════════════════════╗
// ║  SCHOOL OS KENYA — Attendance Routes                         ║
// ╚══════════════════════════════════════════════════════════════╝
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { query, transaction } = require('../db/pool');
const { authenticate, isStaff, isTeacher, isAdmin } = require('../middleware/auth');
const { ok, err, notFound, serverErr, paginate, getPagination, auditLog, validateRequired } = require('../utils/helpers');
const logger = require('../utils/logger');

const router = express.Router();
router.use(authenticate);

// ── POST /api/attendance/bulk — mark entire class ─────────────
router.post('/bulk', isTeacher, async (req, res) => {
  const { classId, date, session, records } = req.body;
  // records: [{ studentId, status, reason }]
  const missing = validateRequired(req.body, ['classId', 'date', 'session', 'records']);
  if (missing) return err(res, `Required: ${missing.join(', ')}`);
  if (!Array.isArray(records) || !records.length) return err(res, 'records must be a non-empty array');

  try {
    await transaction(async (client) => {
      for (const r of records) {
        await client.query(
          `INSERT INTO attendance (id, school_id, student_id, class_id, date, session, status, reason, marked_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (student_id, date, session)
           DO UPDATE SET status = EXCLUDED.status, reason = EXCLUDED.reason, marked_by = EXCLUDED.marked_by`,
          [uuidv4(), req.schoolId, r.studentId, classId, date, session,
           r.status || 'present', r.reason || null, req.user.id]
        );
      }

      // Update attendance log summary
      const present = records.filter(r => r.status === 'present').length;
      const absent  = records.filter(r => r.status === 'absent').length;
      const late    = records.filter(r => r.status === 'late').length;
      const excused = records.filter(r => r.status === 'excused').length;
      await client.query(
        `INSERT INTO attendance_logs (id, school_id, class_id, date, session, total, present, absent, late, excused, marked_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (class_id, date, session)
         DO UPDATE SET present=$7, absent=$8, late=$9, excused=$10, marked_by=$11`,
        [uuidv4(), req.schoolId, classId, date, session,
         records.length, present, absent, late, excused, req.user.id]
      );
    });

    await auditLog({ schoolId: req.schoolId, userId: req.user.id, action:'MARK_ATTENDANCE', resource:'attendance', details: { classId, date, session, count: records.length }, req });
    return ok(res, { marked: records.length }, `Attendance saved for ${records.length} students`);
  } catch (e) {
    logger.error('attendance bulk error:', e.message);
    return serverErr(res, 'Failed to save attendance');
  }
});

// ── GET /api/attendance — get for a class on a date ───────────
router.get('/', isStaff, async (req, res) => {
  const { classId, date, session } = req.query;
  if (!classId || !date) return err(res, 'classId and date required');
  const { rows } = await query(
    `SELECT a.student_id, a.status, a.reason,
            s.first_name, s.last_name, s.adm_no
     FROM students s
     LEFT JOIN attendance a ON a.student_id = s.id AND a.date = $3 AND a.session = $4
     WHERE s.class_id = $1 AND s.school_id = $2 AND s.status = 'active'
     ORDER BY s.last_name, s.first_name`,
    [classId, req.schoolId, date, session || 'morning']
  );
  return ok(res, rows);
});

// ── GET /api/attendance/summary — school-wide for dashboard ───
router.get('/summary', isStaff, async (req, res) => {
  const date = req.query.date || new Date().toISOString().split('T')[0];
  const { rows } = await query(
    `SELECT
      COUNT(s.id) as total_students,
      COUNT(a.id) FILTER (WHERE a.status = 'present') as present,
      COUNT(a.id) FILTER (WHERE a.status = 'absent')  as absent,
      COUNT(a.id) FILTER (WHERE a.status = 'late')    as late,
      ROUND(COUNT(a.id) FILTER (WHERE a.status = 'present')::numeric / NULLIF(COUNT(s.id),0) * 100, 1) as rate
     FROM students s
     LEFT JOIN attendance a ON a.student_id = s.id AND a.date = $2 AND a.session = 'morning'
     WHERE s.school_id = $1 AND s.status = 'active'`,
    [req.schoolId, date]
  );
  return ok(res, rows[0]);
});

// ── GET /api/attendance/monthly — monthly by class ────────────
router.get('/monthly', isStaff, async (req, res) => {
  const { month, year } = req.query;
  const { rows } = await query(
    `SELECT c.name || ' ' || c.stream as class_name,
            COUNT(a.id) FILTER (WHERE a.status = 'present') as present,
            COUNT(a.id) FILTER (WHERE a.status = 'absent')  as absent,
            COUNT(a.id) as total,
            ROUND(COUNT(a.id) FILTER (WHERE a.status='present')::numeric / NULLIF(COUNT(a.id),0)*100,1) as rate
     FROM classes c
     LEFT JOIN attendance a ON a.class_id = c.id
       AND EXTRACT(MONTH FROM a.date) = $2
       AND EXTRACT(YEAR  FROM a.date) = $3
     WHERE c.school_id = $1
     GROUP BY c.id, c.name, c.stream ORDER BY c.name`,
    [req.schoolId, month || new Date().getMonth()+1, year || new Date().getFullYear()]
  );
  return ok(res, rows);
});

module.exports = router;
