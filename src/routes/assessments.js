'use strict';
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const router  = express.Router();
const { query, transaction } = require('../db/pool');
const { authenticate, isTeacher, isStaff } = require('../middleware/auth');
const { ok, created, err, notFound, serverErr, auditLog, validateRequired } = require('../utils/helpers');

router.use(authenticate);

// ── POST /api/assessments — create assessment session ─────────
router.post('/', isTeacher, async (req, res) => {
  const { classId, subjectId, term, year, type, title } = req.body;
  const missing = validateRequired(req.body, ['classId', 'subjectId', 'term', 'year']);
  if (missing) return err(res, `Required: ${missing.join(', ')}`);
  try {
    const { rows } = await query(
      `INSERT INTO assessments (id, school_id, class_id, subject_id, teacher_id, term, year, type, title)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [uuidv4(), req.schoolId, classId, subjectId, req.user.id, term, year, type||'CBC', title||null]
    );
    return created(res, rows[0]);
  } catch (e) { return serverErr(res); }
});

// ── POST /api/assessments/:id/scores — save bulk scores ───────
router.post('/:id/scores', isTeacher, async (req, res) => {
  const { scores } = req.body; // [{ studentId, rubricLevel, score, remarks }]
  if (!Array.isArray(scores)) return err(res, 'scores must be an array');
  try {
    await transaction(async (client) => {
      for (const s of scores) {
        const grade = s.rubricLevel === 4 ? 'EE' : s.rubricLevel === 3 ? 'ME' : s.rubricLevel === 2 ? 'AE' : 'BE';
        await client.query(
          `INSERT INTO assessment_scores (id, assessment_id, student_id, school_id, rubric_level, score, grade, remarks, entered_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (assessment_id, student_id)
           DO UPDATE SET rubric_level=$5, score=$6, grade=$7, remarks=$8, entered_by=$9, updated_at=NOW()`,
          [uuidv4(), req.params.id, s.studentId, req.schoolId, s.rubricLevel||null, s.score||null, grade, s.remarks||null, req.user.id]
        );
      }
    });
    await auditLog({ schoolId: req.schoolId, userId: req.user.id, action:'SAVE_SCORES', resource:'assessments', resourceId: req.params.id, req });
    return ok(res, { saved: scores.length }, 'Scores saved successfully');
  } catch (e) { return serverErr(res); }
});

// ── GET /api/assessments/:id/scores — get scores for assessment
router.get('/:id/scores', isStaff, async (req, res) => {
  const { rows } = await query(
    `SELECT sc.*, s.first_name, s.last_name, s.adm_no
     FROM assessment_scores sc
     JOIN students s ON s.id = sc.student_id
     WHERE sc.assessment_id = $1 AND sc.school_id = $2
     ORDER BY s.last_name, s.first_name`,
    [req.params.id, req.schoolId]
  );
  return ok(res, rows);
});

// ── GET /api/assessments/class/:classId — class report ────────
router.get('/class/:classId', isStaff, async (req, res) => {
  const { term, year } = req.query;
  const { rows } = await query(
    `SELECT s.id, s.first_name, s.last_name, s.adm_no,
            json_object_agg(sub.code, sc.rubric_level) FILTER (WHERE sub.code IS NOT NULL) as scores,
            ROUND(AVG(sc.rubric_level), 2) as average,
            CASE WHEN AVG(sc.rubric_level) >= 3.5 THEN 'EE'
                 WHEN AVG(sc.rubric_level) >= 2.5 THEN 'ME'
                 WHEN AVG(sc.rubric_level) >= 1.5 THEN 'AE'
                 ELSE 'BE' END as overall_grade
     FROM students s
     LEFT JOIN assessment_scores sc ON sc.student_id = s.id AND sc.school_id = $1
     LEFT JOIN assessments a ON a.id = sc.assessment_id AND a.term = $3 AND a.year = $4
     LEFT JOIN subjects sub ON sub.id = a.subject_id
     WHERE s.class_id = $2 AND s.school_id = $1 AND s.status = 'active'
     GROUP BY s.id, s.first_name, s.last_name, s.adm_no
     ORDER BY average DESC NULLS LAST`,
    [req.schoolId, req.params.classId, term||'Term 2', year||2025]
  );
  return ok(res, rows);
});

// ── GET /api/assessments/top-students — leaderboard ──────────
router.get('/top-students', isStaff, async (req, res) => {
  const { rows } = await query(
    `SELECT s.id, s.first_name, s.last_name, s.adm_no,
            c.name as class_name, c.stream,
            ROUND(AVG(sc.rubric_level), 2) as average,
            COUNT(sc.id) as assessments_taken
     FROM students s
     JOIN assessment_scores sc ON sc.student_id = s.id AND sc.school_id = $1
     LEFT JOIN classes c ON c.id = s.class_id
     WHERE s.school_id = $1 AND s.status = 'active'
     GROUP BY s.id, s.first_name, s.last_name, s.adm_no, c.name, c.stream
     HAVING COUNT(sc.id) >= 1
     ORDER BY average DESC LIMIT 20`,
    [req.schoolId]
  );
  return ok(res, rows);
});

module.exports = router;
