'use strict';
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const router  = express.Router();
const { query } = require('../db/pool');
const { authenticate, isAdmin, isAdminOrPrin, isStaff, isTeacher } = require('../middleware/auth');
const { ok, created, err, notFound, serverErr, auditLog, validateRequired } = require('../utils/helpers');
const logger = require('../utils/logger');

router.use(authenticate);

// ════════════════════════════════════════════════════════════
// ACADEMICS — Classes, Subjects, Timetables, Terms
// ════════════════════════════════════════════════════════════

// GET /api/academics/classes
router.get('/classes', isStaff, async (req, res) => {
  const { rows } = await query(
    `SELECT c.*, u.name as teacher_name,
            COUNT(s.id) as student_count
     FROM classes c
     LEFT JOIN users u ON u.id = c.teacher_id
     LEFT JOIN students s ON s.class_id = c.id AND s.status = 'active'
     WHERE c.school_id = $1
     GROUP BY c.id, u.name ORDER BY c.name, c.stream`,
    [req.schoolId]
  );
  return ok(res, rows);
});

// POST /api/academics/classes
router.post('/classes', isAdmin, async (req, res) => {
  const { name, stream, level, teacherId, capacity } = req.body;
  if (!name) return err(res, 'Class name is required');
  const { rows } = await query(
    `INSERT INTO classes (id, school_id, name, stream, level, teacher_id, capacity)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [uuidv4(), req.schoolId, name, stream||null, level||null, teacherId||null, capacity||45]
  );
  return created(res, rows[0], 'Class created');
});

// PUT /api/academics/classes/:id
router.put('/classes/:id', isAdmin, async (req, res) => {
  const { name, stream, level, teacherId, capacity } = req.body;
  const { rows } = await query(
    `UPDATE classes SET name=COALESCE($1,name), stream=COALESCE($2,stream),
     level=COALESCE($3,level), teacher_id=COALESCE($4,teacher_id), capacity=COALESCE($5,capacity)
     WHERE id=$6 AND school_id=$7 RETURNING *`,
    [name, stream, level, teacherId, capacity, req.params.id, req.schoolId]
  );
  if (!rows.length) return notFound(res, 'Class not found');
  return ok(res, rows[0], 'Class updated');
});

// DELETE /api/academics/classes/:id
router.delete('/classes/:id', isAdmin, async (req, res) => {
  const { rows } = await query(
    'SELECT COUNT(*) as cnt FROM students WHERE class_id=$1 AND status=$2', [req.params.id, 'active']
  );
  if (parseInt(rows[0].cnt) > 0) return err(res, 'Cannot delete class with active students. Reassign students first.');
  await query('DELETE FROM classes WHERE id=$1 AND school_id=$2', [req.params.id, req.schoolId]);
  return ok(res, {}, 'Class deleted');
});

// GET /api/academics/subjects
router.get('/subjects', isStaff, async (req, res) => {
  const { rows } = await query(
    `SELECT sub.*, u.name as teacher_name FROM subjects sub
     LEFT JOIN users u ON u.id = sub.teacher_id
     WHERE sub.school_id = $1 AND sub.is_active = TRUE ORDER BY sub.name`,
    [req.schoolId]
  );
  return ok(res, rows);
});

// POST /api/academics/subjects
router.post('/subjects', isAdmin, async (req, res) => {
  const { code, name, level, teacherId, periodsPerWeek } = req.body;
  const missing = validateRequired(req.body, ['code', 'name']);
  if (missing) return err(res, `Required: ${missing.join(', ')}`);
  const { rows } = await query(
    `INSERT INTO subjects (id, school_id, code, name, level, teacher_id, periods_per_week)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [uuidv4(), req.schoolId, code.toUpperCase(), name, level||'All Levels', teacherId||null, periodsPerWeek||4]
  );
  return created(res, rows[0], 'Subject created');
});

// GET /api/academics/timetable/:classId
router.get('/timetable/:classId', isStaff, async (req, res) => {
  const { term, year } = req.query;
  const { rows } = await query(
    `SELECT t.*, sub.name as subject_name, sub.code, u.name as teacher_name
     FROM timetables t
     JOIN subjects sub ON sub.id = t.subject_id
     LEFT JOIN users u ON u.id = t.teacher_id
     WHERE t.class_id = $1 AND t.school_id = $2 AND t.term = $3 AND t.year = $4
     ORDER BY t.day_of_week, t.period_no`,
    [req.params.classId, req.schoolId, term||'Term 2', year||2025]
  );
  return ok(res, rows);
});

// POST /api/academics/timetable
router.post('/timetable', isAdmin, async (req, res) => {
  const { classId, subjectId, teacherId, dayOfWeek, periodNo, startTime, endTime, term, year } = req.body;
  const missing = validateRequired(req.body, ['classId','subjectId','dayOfWeek','periodNo','startTime','endTime']);
  if (missing) return err(res, `Required: ${missing.join(', ')}`);
  try {
    const { rows } = await query(
      `INSERT INTO timetables (id, school_id, class_id, subject_id, teacher_id, day_of_week, period_no, start_time, end_time, term, year)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (class_id, day_of_week, period_no, term, year)
       DO UPDATE SET subject_id=$4, teacher_id=$5, start_time=$8, end_time=$9
       RETURNING *`,
      [uuidv4(), req.schoolId, classId, subjectId, teacherId||null, dayOfWeek, periodNo, startTime, endTime, term||'Term 2', year||2025]
    );
    return created(res, rows[0], 'Timetable slot saved');
  } catch (e) { return serverErr(res); }
});

// GET /api/academics/terms
router.get('/terms', isStaff, async (req, res) => {
  const { rows } = await query('SELECT * FROM terms WHERE school_id=$1 ORDER BY year DESC, term_no', [req.schoolId]);
  return ok(res, rows);
});

// PATCH /api/academics/terms/:id/set-current
router.patch('/terms/:id/set-current', isAdmin, async (req, res) => {
  await query('UPDATE terms SET is_current=FALSE WHERE school_id=$1', [req.schoolId]);
  const { rows } = await query('UPDATE terms SET is_current=TRUE WHERE id=$1 AND school_id=$2 RETURNING *', [req.params.id, req.schoolId]);
  if (!rows.length) return notFound(res, 'Term not found');
  return ok(res, rows[0], 'Current term updated');
});

// ════════════════════════════════════════════════════════════
// ADMISSIONS
// ════════════════════════════════════════════════════════════

// GET /api/admissions
router.get('/admissions', isStaff, async (req, res) => {
  const { status } = req.query;
  let where = ['school_id=$1'], params=[req.schoolId], i=2;
  if (status) { where.push(`status=$${i}`); params.push(status); i++; }
  const { rows } = await query(
    `SELECT * FROM admissions WHERE ${where.join(' AND ')} ORDER BY applied_at DESC`,
    params
  );
  return ok(res, rows);
});

// POST /api/admissions
router.post('/admissions', isStaff, async (req, res) => {
  const { firstName, lastName, dateOfBirth, gender, gradeApplying, previousSchool,
          parentName, parentPhone, parentEmail, address } = req.body;
  const missing = validateRequired(req.body, ['firstName','lastName','gradeApplying','parentName','parentPhone']);
  if (missing) return err(res, `Required: ${missing.join(', ')}`);
  const { rows: cnt } = await query('SELECT COUNT(*) FROM admissions WHERE school_id=$1', [req.schoolId]);
  const refNo = `APP/${new Date().getFullYear()}/${String(parseInt(cnt[0].count)+1).padStart(3,'0')}`;
  const { rows } = await query(
    `INSERT INTO admissions (id, school_id, ref_no, first_name, last_name, date_of_birth, gender,
      grade_applying, previous_school, parent_name, parent_phone, parent_email, address)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [uuidv4(), req.schoolId, refNo, firstName, lastName, dateOfBirth||null, gender||null,
     gradeApplying, previousSchool||null, parentName, parentPhone, parentEmail||null, address||null]
  );
  return created(res, rows[0], `Application ${refNo} submitted successfully`);
});

// PATCH /api/admissions/:id/review
router.patch('/admissions/:id/review', isAdminOrPrin, async (req, res) => {
  const { status, notes } = req.body;
  if (!['approved','rejected','waitlisted'].includes(status)) return err(res, 'Invalid status');
  const { rows } = await query(
    `UPDATE admissions SET status=$1, notes=$2, reviewed_by=$3, reviewed_at=NOW()
     WHERE id=$4 AND school_id=$5 RETURNING *`,
    [status, notes||null, req.user.id, req.params.id, req.schoolId]
  );
  if (!rows.length) return notFound(res, 'Application not found');
  await auditLog({ schoolId: req.schoolId, userId: req.user.id, action:`ADMISSION_${status.toUpperCase()}`, resource:'admissions', resourceId: req.params.id, req });
  return ok(res, rows[0], `Application ${status}`);
});

// ════════════════════════════════════════════════════════════
// INVENTORY
// ════════════════════════════════════════════════════════════

// GET /api/inventory/assets
router.get('/inventory/assets', isStaff, async (req, res) => {
  const { category } = req.query;
  let where = ['school_id=$1'], params=[req.schoolId], i=2;
  if (category) { where.push(`category=$${i}`); params.push(category); i++; }
  const { rows } = await query(`SELECT * FROM assets WHERE ${where.join(' AND ')} ORDER BY category, name`, params);
  return ok(res, rows);
});

// POST /api/inventory/assets
router.post('/inventory/assets', isAdmin, async (req, res) => {
  const { name, category, quantity, condition, location, unitValue, serialNo, purchaseDate } = req.body;
  const missing = validateRequired(req.body, ['name','category']);
  if (missing) return err(res, `Required: ${missing.join(', ')}`);
  const { rows: cnt } = await query('SELECT COUNT(*) FROM assets WHERE school_id=$1', [req.schoolId]);
  const assetId = `AST/${new Date().getFullYear()}/${String(parseInt(cnt[0].count)+1).padStart(3,'0')}`;
  const { rows } = await query(
    `INSERT INTO assets (id, school_id, asset_id, name, category, quantity, condition, location, unit_value, serial_no, purchase_date)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [uuidv4(), req.schoolId, assetId, name, category, quantity||1,
     condition||'Good', location||null, unitValue||0, serialNo||null, purchaseDate||null]
  );
  return created(res, rows[0], 'Asset added');
});

// GET /api/inventory/stock
router.get('/inventory/stock', isStaff, async (req, res) => {
  const { rows } = await query(
    'SELECT * FROM inventory_stock WHERE school_id=$1 ORDER BY category, name', [req.schoolId]
  );
  return ok(res, rows);
});

// POST /api/inventory/stock
router.post('/inventory/stock', isAdmin, async (req, res) => {
  const { name, category, quantity, minLevel, unit, unitCost, supplier } = req.body;
  if (!name) return err(res, 'Item name required');
  const { rows } = await query(
    `INSERT INTO inventory_stock (id, school_id, name, category, quantity, min_level, unit, unit_cost, supplier)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [uuidv4(), req.schoolId, name, category||'General', quantity||0, minLevel||10, unit||'pieces', unitCost||0, supplier||null]
  );
  return created(res, rows[0], 'Stock item added');
});

// PATCH /api/inventory/stock/:id/adjust
router.patch('/inventory/stock/:id/adjust', isStaff, async (req, res) => {
  const { type, quantity, reason } = req.body; // type: 'in'|'out'|'adjustment'
  if (!type || !quantity) return err(res, 'type and quantity required');
  const { rows: curr } = await query('SELECT * FROM inventory_stock WHERE id=$1 AND school_id=$2', [req.params.id, req.schoolId]);
  if (!curr.length) return notFound(res, 'Stock item not found');
  const item = curr[0];
  let newQty = parseFloat(item.quantity);
  if (type === 'in') newQty += parseFloat(quantity);
  else if (type === 'out') { newQty -= parseFloat(quantity); if (newQty < 0) return err(res, 'Cannot reduce below zero'); }
  else newQty = parseFloat(quantity); // adjustment
  await query('UPDATE inventory_stock SET quantity=$1, last_updated=NOW() WHERE id=$2', [newQty, req.params.id]);
  await query(
    `INSERT INTO stock_movements (id, school_id, stock_id, type, quantity, reason, moved_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [uuidv4(), req.schoolId, req.params.id, type, quantity, reason||null, req.user.id]
  );
  return ok(res, { newQuantity: newQty }, 'Stock updated');
});

// GET /api/inventory/purchase-orders
router.get('/inventory/purchase-orders', isStaff, async (req, res) => {
  const { rows } = await query('SELECT * FROM purchase_orders WHERE school_id=$1 ORDER BY created_at DESC', [req.schoolId]);
  return ok(res, rows);
});

// POST /api/inventory/purchase-orders
router.post('/inventory/purchase-orders', isAdmin, async (req, res) => {
  const { item, supplier, quantity, unitPrice, totalAmount, notes } = req.body;
  const missing = validateRequired(req.body, ['item','quantity','totalAmount']);
  if (missing) return err(res, `Required: ${missing.join(', ')}`);
  const { rows: cnt } = await query('SELECT COUNT(*) FROM purchase_orders WHERE school_id=$1', [req.schoolId]);
  const poNo = `PO/${new Date().getFullYear()}/${String(parseInt(cnt[0].count)+1).padStart(3,'0')}`;
  const { rows } = await query(
    `INSERT INTO purchase_orders (id, school_id, po_no, item, supplier, quantity, unit_price, total_amount, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [uuidv4(), req.schoolId, poNo, item, supplier||null, quantity, unitPrice||0, totalAmount, notes||null, req.user.id]
  );
  return created(res, rows[0], `Purchase order ${poNo} created`);
});

// PATCH /api/inventory/purchase-orders/:id/approve
router.patch('/inventory/purchase-orders/:id/approve', isAdmin, async (req, res) => {
  const { rows } = await query(
    `UPDATE purchase_orders SET status='approved', approved_by=$1 WHERE id=$2 AND school_id=$3 RETURNING *`,
    [req.user.id, req.params.id, req.schoolId]
  );
  if (!rows.length) return notFound(res, 'Purchase order not found');
  return ok(res, rows[0], 'Purchase order approved');
});

// ════════════════════════════════════════════════════════════
// TRANSPORT
// ════════════════════════════════════════════════════════════

router.get('/transport/vehicles', isStaff, async (req, res) => {
  const { rows } = await query(
    `SELECT v.*, d.name as driver_name, d.phone as driver_phone, d.license_expiry
     FROM vehicles v LEFT JOIN drivers d ON d.id = v.driver_id
     WHERE v.school_id=$1 ORDER BY v.reg_no`, [req.schoolId]
  );
  return ok(res, rows);
});

router.post('/transport/vehicles', isAdmin, async (req, res) => {
  const { regNo, makeModel, type, capacity, fuelType, nextService, insuranceExpiry, inspectionExpiry } = req.body;
  if (!regNo) return err(res, 'Registration number required');
  try {
    const { rows } = await query(
      `INSERT INTO vehicles (id, school_id, reg_no, make_model, type, capacity, fuel_type, next_service, insurance_expiry, inspection_expiry)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [uuidv4(), req.schoolId, regNo.toUpperCase(), makeModel||null, type||'School Bus',
       capacity||30, fuelType||'Diesel', nextService||null, insuranceExpiry||null, inspectionExpiry||null]
    );
    return created(res, rows[0], `Vehicle ${regNo} added`);
  } catch (e) {
    if (e.code === '23505') return err(res, 'Vehicle with this registration already exists');
    return serverErr(res);
  }
});

router.get('/transport/drivers', isStaff, async (req, res) => {
  const { rows } = await query('SELECT * FROM drivers WHERE school_id=$1 ORDER BY name', [req.schoolId]);
  return ok(res, rows);
});

router.post('/transport/drivers', isAdmin, async (req, res) => {
  const { name, phone, licenseNo, licenseExpiry, psvBadge, vehicleId } = req.body;
  const missing = validateRequired(req.body, ['name','phone']);
  if (missing) return err(res, `Required: ${missing.join(', ')}`);
  const { rows } = await query(
    `INSERT INTO drivers (id, school_id, name, phone, license_no, license_expiry, psv_badge, vehicle_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [uuidv4(), req.schoolId, name, phone, licenseNo||null, licenseExpiry||null, psvBadge||null, vehicleId||null]
  );
  return created(res, rows[0], 'Driver added');
});

router.get('/transport/routes', isStaff, async (req, res) => {
  const { rows } = await query(
    `SELECT r.*, v.reg_no, v.make_model, d.name as driver_name
     FROM routes r LEFT JOIN vehicles v ON v.id=r.vehicle_id LEFT JOIN drivers d ON d.id=r.driver_id
     WHERE r.school_id=$1 ORDER BY r.name`, [req.schoolId]
  );
  return ok(res, rows);
});

router.post('/transport/routes', isAdmin, async (req, res) => {
  const { name, stops, distanceKm, vehicleId, driverId, feePerTerm } = req.body;
  if (!name) return err(res, 'Route name required');
  const { rows } = await query(
    `INSERT INTO routes (id, school_id, name, stops, distance_km, vehicle_id, driver_id, fee_per_term)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [uuidv4(), req.schoolId, name, stops||null, distanceKm||null, vehicleId||null, driverId||null, feePerTerm||0]
  );
  return created(res, rows[0], 'Route added');
});

// ════════════════════════════════════════════════════════════
// ANALYTICS DASHBOARD
// ════════════════════════════════════════════════════════════

router.get('/analytics/dashboard', isAdminOrPrin, async (req, res) => {
  try {
    const [students, fees, attendance, staff, events] = await Promise.all([
      query(`SELECT COUNT(*) as total, COUNT(*) FILTER (WHERE gender='Male') as male,
             COUNT(*) FILTER (WHERE gender='Female') as female,
             COUNT(*) FILTER (WHERE status='active') as active
             FROM students WHERE school_id=$1`, [req.schoolId]),
      query(`SELECT SUM(total_amount) as billed, SUM(amount_paid) as collected,
             SUM(balance) as outstanding,
             ROUND(SUM(amount_paid)/NULLIF(SUM(total_amount),0)*100,1) as rate
             FROM invoices WHERE school_id=$1 AND term='Term 2' AND year=2025`, [req.schoolId]),
      query(`SELECT COUNT(*) FILTER (WHERE status='present') as present,
             COUNT(*) as total,
             ROUND(COUNT(*) FILTER (WHERE status='present')::numeric/NULLIF(COUNT(*),0)*100,1) as rate
             FROM attendance WHERE school_id=$1 AND date=CURRENT_DATE AND session='morning'`, [req.schoolId]),
      query(`SELECT COUNT(*) as total, COUNT(*) FILTER (WHERE role='Teacher') as teachers
             FROM employees WHERE school_id=$1 AND status='active'`, [req.schoolId]),
      query(`SELECT title, event_date, type FROM events WHERE school_id=$1 AND event_date >= CURRENT_DATE ORDER BY event_date LIMIT 5`, [req.schoolId]),
    ]);

    return ok(res, {
      students:   students.rows[0],
      fees:       fees.rows[0],
      attendance: attendance.rows[0],
      staff:      staff.rows[0],
      upcoming:   events.rows,
    });
  } catch (e) {
    logger.error('analytics error:', e.message);
    return serverErr(res);
  }
});

router.get('/analytics/fees-trend', isAdminOrPrin, async (req, res) => {
  const { rows } = await query(
    `SELECT TO_CHAR(payment_date,'Mon YYYY') as month,
            SUM(amount) as collected, COUNT(*) as transactions
     FROM payments WHERE school_id=$1 AND payment_date >= CURRENT_DATE - INTERVAL '6 months'
     GROUP BY TO_CHAR(payment_date,'Mon YYYY'), DATE_TRUNC('month', payment_date)
     ORDER BY DATE_TRUNC('month', payment_date)`, [req.schoolId]
  );
  return ok(res, rows);
});

router.get('/analytics/attendance-by-class', isAdminOrPrin, async (req, res) => {
  const { rows } = await query(
    `SELECT c.name || ' ' || c.stream as class_name,
            COUNT(a.id) FILTER (WHERE a.status='present') as present,
            COUNT(a.id) as total,
            ROUND(COUNT(a.id) FILTER (WHERE a.status='present')::numeric/NULLIF(COUNT(a.id),0)*100,1) as rate
     FROM classes c LEFT JOIN attendance a ON a.class_id=c.id AND a.date >= CURRENT_DATE - INTERVAL '30 days'
     WHERE c.school_id=$1 GROUP BY c.id, c.name, c.stream ORDER BY c.name`, [req.schoolId]
  );
  return ok(res, rows);
});

// ════════════════════════════════════════════════════════════
// SCHOOL SETTINGS
// ════════════════════════════════════════════════════════════

router.get('/settings/school', isStaff, async (req, res) => {
  const { rows } = await query('SELECT * FROM schools WHERE id=$1', [req.schoolId]);
  if (!rows.length) return notFound(res, 'School not found');
  return ok(res, rows[0]);
});

router.put('/settings/school', isAdmin, async (req, res) => {
  const { name, phone, email, county, subcounty, principal, motto, website } = req.body;
  const { rows } = await query(
    `UPDATE schools SET name=COALESCE($1,name), phone=COALESCE($2,phone), email=COALESCE($3,email),
     county=COALESCE($4,county), subcounty=COALESCE($5,subcounty), principal=COALESCE($6,principal),
     motto=COALESCE($7,motto), website=COALESCE($8,website), updated_at=NOW()
     WHERE id=$9 RETURNING *`,
    [name, phone, email, county, subcounty, principal, motto, website, req.schoolId]
  );
  await auditLog({ schoolId: req.schoolId, userId: req.user.id, action:'UPDATE_SCHOOL', resource:'schools', req });
  return ok(res, rows[0], 'School settings saved');
});

// GET /api/users — list school users
router.get('/settings/users', isAdmin, async (req, res) => {
  const { rows } = await query(
    `SELECT id, name, email, role, phone, is_active, last_login, created_at
     FROM users WHERE school_id=$1 ORDER BY role, name`, [req.schoolId]
  );
  return ok(res, rows);
});

// POST /api/settings/users — create new system user
router.post('/settings/users', isAdmin, async (req, res) => {
  const { name, email, password, role, phone } = req.body;
  const missing = validateRequired(req.body, ['name','email','password','role']);
  if (missing) return err(res, `Required: ${missing.join(', ')}`);
  if (password.length < 8) return err(res, 'Password must be at least 8 characters');
  try {
    const bcrypt = require('bcryptjs');
    const hash = await bcrypt.hash(password, parseInt(process.env.BCRYPT_ROUNDS)||12);
    const { rows } = await query(
      `INSERT INTO users (id, school_id, name, email, password_hash, role, phone)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, name, email, role, phone, is_active`,
      [uuidv4(), req.schoolId, name, email.toLowerCase().trim(), hash, role, phone||null]
    );
    await auditLog({ schoolId: req.schoolId, userId: req.user.id, action:'CREATE_USER', resource:'users', resourceId: rows[0].id, req });
    return created(res, rows[0], `User ${name} created successfully`);
  } catch (e) {
    if (e.code === '23505') return err(res, 'Email already exists for this school');
    return serverErr(res);
  }
});

// GET /api/settings/audit-logs
router.get('/settings/audit-logs', isAdmin, async (req, res) => {
  const { rows } = await query(
    `SELECT al.*, u.name as user_name FROM audit_logs al
     LEFT JOIN users u ON u.id = al.user_id
     WHERE al.school_id=$1 ORDER BY al.created_at DESC LIMIT 100`, [req.schoolId]
  );
  return ok(res, rows);
});

module.exports = router;
