'use strict';
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const router  = express.Router();
const { query, transaction } = require('../db/pool');
const { authenticate, isAdmin, isAdminOrPrin, isStaff } = require('../middleware/auth');
const { ok, created, err, notFound, serverErr, paginate, getPagination, auditLog, validateRequired } = require('../utils/helpers');
const logger = require('../utils/logger');

router.use(authenticate);

// ════════════════════════════════════════════════════════════
// EMPLOYEES
// ════════════════════════════════════════════════════════════

// GET /api/hr/employees
router.get('/employees', isStaff, async (req, res) => {
  const { page, limit, offset } = getPagination(req);
  const { search, department, role } = req.query;
  let where = ['school_id = $1'], params = [req.schoolId], i = 2;
  if (search) { where.push(`(first_name ILIKE $${i} OR last_name ILIKE $${i} OR staff_id ILIKE $${i})`); params.push(`%${search}%`); i++; }
  if (department) { where.push(`department = $${i}`); params.push(department); i++; }
  if (role) { where.push(`role = $${i}`); params.push(role); i++; }
  const whereStr = where.join(' AND ');
  const count = await query(`SELECT COUNT(*) FROM employees WHERE ${whereStr}`, params);
  const { rows } = await query(
    `SELECT id, staff_id, first_name, last_name, role, department, phone, email, basic_salary, status, join_date
     FROM employees WHERE ${whereStr} ORDER BY last_name, first_name LIMIT $${i} OFFSET $${i+1}`,
    [...params, limit, offset]
  );
  return paginate(res, rows, parseInt(count.rows[0].count), page, limit);
});

// POST /api/hr/employees
router.post('/employees', isAdmin, async (req, res) => {
  const { firstName, lastName, role, department, phone, email, idNumber, kraPin,
          nssfNo, nhifNo, basicSalary, houseAllowance, transportAllowance, joinDate,
          contractType, bankName, bankAccount } = req.body;
  const missing = validateRequired(req.body, ['firstName', 'lastName', 'role', 'basicSalary']);
  if (missing) return err(res, `Required: ${missing.join(', ')}`);
  try {
    const { rows: cnt } = await query('SELECT COUNT(*) FROM employees WHERE school_id = $1', [req.schoolId]);
    const staffId = `STF/${new Date().getFullYear()}/${String(parseInt(cnt[0].count)+1).padStart(3,'0')}`;
    const { rows } = await query(
      `INSERT INTO employees (id, school_id, staff_id, first_name, last_name, role, department,
        phone, email, id_number, kra_pin, nssf_no, nhif_no, basic_salary, house_allowance,
        transport_allowance, join_date, contract_type, bank_name, bank_account)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING *`,
      [uuidv4(), req.schoolId, staffId, firstName.trim(), lastName.trim(), role, department||null,
       phone||null, email||null, idNumber||null, kraPin||null, nssfNo||null, nhifNo||null,
       basicSalary, houseAllowance||0, transportAllowance||0, joinDate||null,
       contractType||'permanent', bankName||null, bankAccount||null]
    );
    await auditLog({ schoolId: req.schoolId, userId: req.user.id, action:'CREATE_EMPLOYEE', resource:'employees', resourceId: rows[0].id, req });
    return created(res, rows[0], `Staff member ${firstName} ${lastName} created (${staffId})`);
  } catch (e) { logger.error('create employee:', e.message); return serverErr(res); }
});

// PUT /api/hr/employees/:id
router.put('/employees/:id', isAdmin, async (req, res) => {
  const { firstName, lastName, role, department, phone, email, basicSalary,
          houseAllowance, transportAllowance, status, bankAccount, bankName } = req.body;
  const { rows } = await query(
    `UPDATE employees SET
      first_name = COALESCE($1, first_name), last_name = COALESCE($2, last_name),
      role = COALESCE($3, role), department = COALESCE($4, department),
      phone = COALESCE($5, phone), email = COALESCE($6, email),
      basic_salary = COALESCE($7, basic_salary), house_allowance = COALESCE($8, house_allowance),
      transport_allowance = COALESCE($9, transport_allowance), status = COALESCE($10, status),
      bank_name = COALESCE($11, bank_name), bank_account = COALESCE($12, bank_account)
     WHERE id = $13 AND school_id = $14 RETURNING *`,
    [firstName, lastName, role, department, phone, email, basicSalary,
     houseAllowance, transportAllowance, status, bankName, bankAccount,
     req.params.id, req.schoolId]
  );
  if (!rows.length) return notFound(res, 'Employee not found');
  return ok(res, rows[0], 'Employee updated');
});

// DELETE /api/hr/employees/:id (soft delete)
router.delete('/employees/:id', isAdmin, async (req, res) => {
  const { rows } = await query(
    "UPDATE employees SET status = 'inactive' WHERE id = $1 AND school_id = $2 RETURNING id",
    [req.params.id, req.schoolId]
  );
  if (!rows.length) return notFound(res, 'Employee not found');
  return ok(res, {}, 'Employee deactivated');
});

// GET /api/hr/employees/stats
router.get('/employees/stats', isAdminOrPrin, async (req, res) => {
  const { rows } = await query(
    `SELECT COUNT(*) as total,
            COUNT(*) FILTER (WHERE status = 'active') as active,
            COUNT(*) FILTER (WHERE role = 'Teacher') as teachers,
            ROUND(AVG(basic_salary),0) as avg_salary,
            SUM(basic_salary) as total_salary_bill
     FROM employees WHERE school_id = $1`,
    [req.schoolId]
  );
  return ok(res, rows[0]);
});

// ════════════════════════════════════════════════════════════
// LEAVE MANAGEMENT
// ════════════════════════════════════════════════════════════

// GET /api/hr/leave
router.get('/leave', isStaff, async (req, res) => {
  const { status } = req.query;
  let where = ['lr.school_id = $1'], params = [req.schoolId], i = 2;
  if (status) { where.push(`lr.status = $${i}`); params.push(status); i++; }
  const { rows } = await query(
    `SELECT lr.*, e.first_name || ' ' || e.last_name as employee_name, e.role, e.department,
            u.name as approved_by_name
     FROM leave_requests lr
     JOIN employees e ON e.id = lr.employee_id
     LEFT JOIN users u ON u.id = lr.approved_by
     WHERE ${where.join(' AND ')}
     ORDER BY lr.created_at DESC`,
    params
  );
  return ok(res, rows);
});

// POST /api/hr/leave
router.post('/leave', isStaff, async (req, res) => {
  const { employeeId, leaveType, fromDate, toDate, days, reason } = req.body;
  const missing = validateRequired(req.body, ['employeeId', 'leaveType', 'fromDate', 'toDate', 'days']);
  if (missing) return err(res, `Required: ${missing.join(', ')}`);
  try {
    const { rows } = await query(
      `INSERT INTO leave_requests (id, school_id, employee_id, leave_type, from_date, to_date, days, reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [uuidv4(), req.schoolId, employeeId, leaveType, fromDate, toDate, days, reason||null]
    );
    return created(res, rows[0], 'Leave request submitted');
  } catch (e) { return serverErr(res); }
});

// PATCH /api/hr/leave/:id/approve
router.patch('/leave/:id/approve', isAdminOrPrin, async (req, res) => {
  const { action } = req.body; // 'approved' | 'rejected'
  if (!['approved','rejected'].includes(action)) return err(res, 'action must be approved or rejected');
  const { rows } = await query(
    `UPDATE leave_requests SET status = $1, approved_by = $2, approved_at = NOW()
     WHERE id = $3 AND school_id = $4 RETURNING *`,
    [action, req.user.id, req.params.id, req.schoolId]
  );
  if (!rows.length) return notFound(res, 'Leave request not found');
  await auditLog({ schoolId: req.schoolId, userId: req.user.id, action:`LEAVE_${action.toUpperCase()}`, resource:'leave', resourceId: req.params.id, req });
  return ok(res, rows[0], `Leave request ${action}`);
});

// ════════════════════════════════════════════════════════════
// PAYROLL
// ════════════════════════════════════════════════════════════

// Kenyan tax computation (KRA 2024 bands)
function computePayroll(emp) {
  const basic   = parseFloat(emp.basic_salary)    || 0;
  const house   = parseFloat(emp.house_allowance) || Math.round(basic * 0.15);
  const transp  = parseFloat(emp.transport_allowance) || 2000;
  const gross   = basic + house + transp;

  // NHIF (2024 rates)
  const nhif = gross >= 100000 ? 1700 : gross >= 80000 ? 1600 : gross >= 60000 ? 1500
    : gross >= 40000 ? 1200 : gross >= 12000 ? 750 : 300;

  // NSSF (Tier I + Tier II — Kenya 2024)
  const tierI  = Math.min(basic, 7000) * 0.06;
  const tierII = Math.min(Math.max(basic - 7000, 0), 29000) * 0.06;
  const nssf   = Math.min(tierI + tierII, 2160);

  // PAYE (Kenya KRA 2024 bands)
  const taxable = gross - nhif - nssf;
  let paye = 0;
  if (taxable > 57667)      paye = 16950 + (taxable - 57667) * 0.30;
  else if (taxable > 32667) paye = 8900  + (taxable - 32667) * 0.25;
  else if (taxable > 24000) paye = 2666  + (taxable - 24000) * 0.15;
  else if (taxable > 12000) paye = 666   + (taxable - 12000) * 0.10;
  else                       paye = taxable * 0.10;
  // Personal relief (KSh 2400/month)
  paye = Math.max(0, Math.round(paye) - 2400);

  const net = Math.round(gross - nhif - nssf - paye);
  return { basic, house, transp, gross: Math.round(gross), nhif, nssf: Math.round(nssf), paye, net };
}

// GET /api/hr/payroll?month=6&year=2025
router.get('/payroll', isAdminOrPrin, async (req, res) => {
  const month = parseInt(req.query.month) || new Date().getMonth() + 1;
  const year  = parseInt(req.query.year)  || new Date().getFullYear();

  const { rows: emps } = await query(
    `SELECT id, staff_id, first_name, last_name, role, basic_salary, house_allowance, transport_allowance
     FROM employees WHERE school_id = $1 AND status = 'active'`,
    [req.schoolId]
  );

  // Compute payroll for each employee
  const payslips = emps.map(emp => ({ ...emp, ...computePayroll(emp) }));
  const totals = payslips.reduce((acc, p) => ({
    gross: acc.gross + p.gross, nhif: acc.nhif + p.nhif,
    nssf: acc.nssf + p.nssf, paye: acc.paye + p.paye, net: acc.net + p.net,
  }), { gross: 0, nhif: 0, nssf: 0, paye: 0, net: 0 });

  return ok(res, { month, year, payslips, totals });
});

// POST /api/hr/payroll/generate — persist payroll for a month
router.post('/payroll/generate', isAdmin, async (req, res) => {
  const { month, year } = req.body;
  if (!month || !year) return err(res, 'month and year required');
  try {
    const { rows: emps } = await query(
      'SELECT * FROM employees WHERE school_id = $1 AND status = $2', [req.schoolId, 'active']
    );
    let created_count = 0;
    for (const emp of emps) {
      const p = computePayroll(emp);
      await query(
        `INSERT INTO payroll (id, school_id, employee_id, month, year, basic_salary, house_allowance,
          transport, gross_pay, nhif_deduction, nssf_deduction, paye_deduction, net_pay, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'draft')
         ON CONFLICT (employee_id, month, year) DO UPDATE
         SET gross_pay=$9, nhif_deduction=$10, nssf_deduction=$11, paye_deduction=$12, net_pay=$13`,
        [uuidv4(), req.schoolId, emp.id, month, year,
         p.basic, p.house, p.transp, p.gross, p.nhif, p.nssf, p.paye, p.net]
      );
      created_count++;
    }
    await auditLog({ schoolId: req.schoolId, userId: req.user.id, action:'GENERATE_PAYROLL', resource:'payroll', details: { month, year, count: created_count }, req });
    return ok(res, { generated: created_count, month, year }, `Payroll generated for ${created_count} employees`);
  } catch (e) { logger.error('payroll generate:', e.message); return serverErr(res); }
});

module.exports = router;
