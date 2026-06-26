'use strict';
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const router  = express.Router();
const { query, transaction } = require('../db/pool');
const { authenticate, isStaff, isAdmin } = require('../middleware/auth');
const { ok, created, err, notFound, serverErr, paginate, getPagination, auditLog, validateRequired, generateAdmNo } = require('../utils/helpers');
const logger = require('../utils/logger');

router.use(authenticate);

// ── GET /api/students — list with search, filter, pagination ──
router.get('/', isStaff, async (req, res) => {
  const { page, limit, offset } = getPagination(req);
  const { search, classId, status, gender } = req.query;

  let where = ['s.school_id = $1'];
  const params = [req.schoolId];
  let i = 2;

  if (search) {
    where.push(`(to_tsvector('english', s.first_name || ' ' || s.last_name) @@ plainto_tsquery('english', $${i}) OR s.adm_no ILIKE $${i+1})`);
    params.push(search, `%${search}%`);
    i += 2;
  }
  if (classId) { where.push(`s.class_id = $${i}`); params.push(classId); i++; }
  if (status)  { where.push(`s.status = $${i}`);   params.push(status);  i++; }
  if (gender)  { where.push(`s.gender = $${i}`);   params.push(gender);  i++; }

  const whereStr = where.join(' AND ');

  try {
    const countRes = await query(`SELECT COUNT(*) FROM students s WHERE ${whereStr}`, params);
    const total = parseInt(countRes.rows[0].count);

    const { rows } = await query(
      `SELECT s.id, s.adm_no, s.first_name, s.last_name, s.gender, s.status,
              s.admission_date, s.photo_url, s.medical_notes,
              c.name as class_name, c.stream,
              g.name as guardian_name, g.phone as guardian_phone,
              inv.total_amount, inv.amount_paid, inv.balance, inv.status as fee_status
       FROM students s
       LEFT JOIN classes c ON c.id = s.class_id
       LEFT JOIN guardians g ON g.student_id = s.id AND g.is_primary = TRUE
       LEFT JOIN invoices inv ON inv.student_id = s.id AND inv.term = 'Term 2' AND inv.year = 2025
       WHERE ${whereStr}
       ORDER BY s.last_name, s.first_name
       LIMIT $${i} OFFSET $${i+1}`,
      [...params, limit, offset]
    );

    return paginate(res, rows, total, page, limit);
  } catch (e) {
    logger.error('students list error:', e.message);
    return serverErr(res);
  }
});

// ── GET /api/students/:id — single student with full detail ───
router.get('/:id', isStaff, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT s.*, c.name as class_name, c.stream,
              json_agg(DISTINCT jsonb_build_object(
                'id',g.id,'name',g.name,'relationship',g.relationship,
                'phone',g.phone,'email',g.email,'is_primary',g.is_primary
              )) FILTER (WHERE g.id IS NOT NULL) as guardians,
              json_agg(DISTINCT jsonb_build_object(
                'id',inv.id,'term',inv.term,'year',inv.year,
                'total',inv.total_amount,'paid',inv.amount_paid,
                'balance',inv.balance,'status',inv.status
              )) FILTER (WHERE inv.id IS NOT NULL) as invoices
       FROM students s
       LEFT JOIN classes c ON c.id = s.class_id
       LEFT JOIN guardians g ON g.student_id = s.id
       LEFT JOIN invoices inv ON inv.student_id = s.id
       WHERE s.id = $1 AND s.school_id = $2
       GROUP BY s.id, c.name, c.stream`,
      [req.params.id, req.schoolId]
    );
    if (!rows.length) return notFound(res, 'Student not found');
    return ok(res, rows[0]);
  } catch (e) {
    return serverErr(res);
  }
});

// ── POST /api/students — create new student ───────────────────
router.post('/', isAdmin, async (req, res) => {
  const { firstName, lastName, gender, dateOfBirth, classId, stream,
          guardianName, guardianPhone, guardianEmail, medicalNotes,
          previousSchool, religion, bloodGroup, nemisNo, admNo } = req.body;

  const missing = validateRequired(req.body, ['firstName', 'lastName', 'guardianName', 'guardianPhone']);
  if (missing) return err(res, `Required: ${missing.join(', ')}`);

  try {
    const result = await transaction(async (client) => {
      // Auto-generate adm number if not provided
      const { rows: school } = await client.query('SELECT code FROM schools WHERE id = $1', [req.schoolId]);
      const prefix = school[0]?.code?.split('/')[0] || 'SCH';
      const { rows: cnt } = await client.query('SELECT COUNT(*) FROM students WHERE school_id = $1', [req.schoolId]);
      const finalAdmNo = admNo || `${prefix}/${new Date().getFullYear()}/${String(parseInt(cnt[0].count)+1).padStart(3,'0')}`;

      // Check duplicate
      const dup = await client.query('SELECT id FROM students WHERE adm_no = $1 AND school_id = $2', [finalAdmNo, req.schoolId]);
      if (dup.rows.length) throw new Error(`Admission number ${finalAdmNo} already exists`);

      const sid = uuidv4();
      await client.query(
        `INSERT INTO students (id, school_id, adm_no, first_name, last_name, gender, date_of_birth,
          class_id, stream, medical_notes, previous_school, religion, blood_group, nemis_no)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [sid, req.schoolId, finalAdmNo, firstName.trim(), lastName.trim(),
         gender, dateOfBirth || null, classId || null, stream || null,
         medicalNotes || null, previousSchool || null, religion || null,
         bloodGroup || null, nemisNo || null]
      );

      await client.query(
        `INSERT INTO guardians (id, student_id, school_id, name, phone, email, is_primary)
         VALUES ($1,$2,$3,$4,$5,$6,TRUE)`,
        [uuidv4(), sid, req.schoolId, guardianName.trim(), guardianPhone, guardianEmail || null]
      );

      // Auto-create invoice for current term if class is set
      if (classId) {
        const { rows: cls } = await client.query('SELECT level FROM classes WHERE id = $1', [classId]);
        const level = cls[0]?.level || 'Senior';
        const fee   = level === 'JSS' ? 11000 : 15000;
        await client.query(
          `INSERT INTO invoices (id, school_id, student_id, term, year, total_amount, due_date)
           VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (student_id, term, year) DO NOTHING`,
          [uuidv4(), req.schoolId, sid, 'Term 2', 2025, fee, '2025-06-30']
        );
      }

      // History log
      await client.query(
        `INSERT INTO student_history (id, student_id, school_id, event_type, description, done_by)
         VALUES ($1,$2,$3,'ADMISSION','Student admitted to school',$4)`,
        [uuidv4(), sid, req.schoolId, req.user.id]
      );

      return sid;
    });

    await auditLog({ schoolId: req.schoolId, userId: req.user.id, action:'CREATE_STUDENT', resource:'students', resourceId: result, req });
    const { rows } = await query('SELECT * FROM students WHERE id = $1', [result]);
    return created(res, rows[0], 'Student admitted successfully');
  } catch (e) {
    if (e.message.includes('already exists')) return err(res, e.message);
    logger.error('create student error:', e.message);
    return serverErr(res, 'Failed to create student');
  }
});

// ── PUT /api/students/:id — update student ────────────────────
router.put('/:id', isStaff, async (req, res) => {
  const { firstName, lastName, gender, dateOfBirth, classId, stream, medicalNotes, status, previousSchool, nemisNo } = req.body;
  try {
    const { rows } = await query(
      `UPDATE students SET
        first_name = COALESCE($1, first_name),
        last_name  = COALESCE($2, last_name),
        gender     = COALESCE($3::gender_type, gender),
        date_of_birth = COALESCE($4, date_of_birth),
        class_id   = COALESCE($5, class_id),
        stream     = COALESCE($6, stream),
        medical_notes = COALESCE($7, medical_notes),
        status     = COALESCE($8::student_status, status),
        previous_school = COALESCE($9, previous_school),
        nemis_no   = COALESCE($10, nemis_no),
        updated_at = NOW()
       WHERE id = $11 AND school_id = $12
       RETURNING *`,
      [firstName, lastName, gender, dateOfBirth, classId, stream,
       medicalNotes, status, previousSchool, nemisNo, req.params.id, req.schoolId]
    );
    if (!rows.length) return notFound(res, 'Student not found');
    await auditLog({ schoolId: req.schoolId, userId: req.user.id, action:'UPDATE_STUDENT', resource:'students', resourceId: req.params.id, req });
    return ok(res, rows[0], 'Student updated');
  } catch (e) {
    return serverErr(res);
  }
});

// ── DELETE /api/students/:id — soft delete (set inactive) ─────
router.delete('/:id', isAdmin, async (req, res) => {
  try {
    const { rows } = await query(
      "UPDATE students SET status = 'inactive', updated_at = NOW() WHERE id = $1 AND school_id = $2 RETURNING id, adm_no",
      [req.params.id, req.schoolId]
    );
    if (!rows.length) return notFound(res, 'Student not found');
    await auditLog({ schoolId: req.schoolId, userId: req.user.id, action:'DEACTIVATE_STUDENT', resource:'students', resourceId: req.params.id, req });
    return ok(res, {}, 'Student deactivated');
  } catch (e) {
    return serverErr(res);
  }
});

// ── GET /api/students/:id/attendance — attendance history ─────
router.get('/:id/attendance', isStaff, async (req, res) => {
  const { month, year } = req.query;
  let where = 'a.student_id = $1 AND a.school_id = $2';
  const params = [req.params.id, req.schoolId];
  if (month && year) {
    where += ` AND EXTRACT(MONTH FROM a.date) = $3 AND EXTRACT(YEAR FROM a.date) = $4`;
    params.push(month, year);
  }
  const { rows } = await query(
    `SELECT a.date, a.session, a.status, a.reason FROM attendance a WHERE ${where} ORDER BY a.date DESC`,
    params
  );
  return ok(res, rows);
});

// ── GET /api/students/:id/assessment-scores ───────────────────
router.get('/:id/scores', isStaff, async (req, res) => {
  const { rows } = await query(
    `SELECT s.name as subject, a.term, a.year, a.type, sc.rubric_level, sc.score, sc.grade, sc.remarks
     FROM assessment_scores sc
     JOIN assessments a ON a.id = sc.assessment_id
     JOIN subjects s ON s.id = a.subject_id
     WHERE sc.student_id = $1 AND sc.school_id = $2
     ORDER BY a.year DESC, a.term DESC`,
    [req.params.id, req.schoolId]
  );
  return ok(res, rows);
});

// ── GET /api/students/stats/summary — dashboard stats ─────────
router.get('/stats/summary', isStaff, async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT
        COUNT(*) as total,
        COUNT(*) FILTER (WHERE gender = 'Male') as male,
        COUNT(*) FILTER (WHERE gender = 'Female') as female,
        COUNT(*) FILTER (WHERE status = 'active') as active,
        COUNT(*) FILTER (WHERE admission_date >= CURRENT_DATE - INTERVAL '30 days') as new_this_month
       FROM students WHERE school_id = $1 AND status != 'inactive'`,
      [req.schoolId]
    );
    return ok(res, rows[0]);
  } catch (e) {
    return serverErr(res);
  }
});

module.exports = router;
