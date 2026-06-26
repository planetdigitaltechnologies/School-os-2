'use strict';
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const axios   = require('axios');
const router  = express.Router();
const { query, transaction } = require('../db/pool');
const { authenticate, isStaff, isAccountant, isAdmin } = require('../middleware/auth');
const { ok, created, err, notFound, serverErr, paginate, getPagination, auditLog, validateRequired, normalizePhone, generateReceiptNo } = require('../utils/helpers');
const logger  = require('../utils/logger');

router.use(authenticate);

// ── GET /api/fees/structures ──────────────────────────────────
router.get('/structures', isStaff, async (req, res) => {
  const { rows } = await query(
    'SELECT * FROM fee_structures WHERE school_id = $1 AND is_active = TRUE ORDER BY level, item',
    [req.schoolId]
  );
  return ok(res, rows);
});

// ── POST /api/fees/structures ─────────────────────────────────
router.post('/structures', isAdmin, async (req, res) => {
  const { item, level, term1, term2, term3 } = req.body;
  const missing = validateRequired(req.body, ['item', 'level', 'term1']);
  if (missing) return err(res, `Required: ${missing.join(', ')}`);
  try {
    const { rows } = await query(
      'INSERT INTO fee_structures (id, school_id, item, level, term_1, term_2, term_3) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
      [uuidv4(), req.schoolId, item, level, term1||0, term2||0, term3||0]
    );
    return created(res, rows[0], 'Fee structure created');
  } catch (e) { return serverErr(res); }
});

// ── GET /api/fees/invoices — list with balances ───────────────
router.get('/invoices', isStaff, async (req, res) => {
  const { page, limit, offset } = getPagination(req);
  const { search, status, classId, term, year } = req.query;

  let where = ['i.school_id = $1'];
  const params = [req.schoolId];
  let idx = 2;

  if (search) {
    where.push(`(s.first_name ILIKE $${idx} OR s.last_name ILIKE $${idx} OR s.adm_no ILIKE $${idx})`);
    params.push(`%${search}%`); idx++;
  }
  if (status)  { where.push(`i.status = $${idx}`);   params.push(status); idx++; }
  if (classId) { where.push(`s.class_id = $${idx}`); params.push(classId); idx++; }
  if (term)    { where.push(`i.term = $${idx}`);      params.push(term); idx++; }
  if (year)    { where.push(`i.year = $${idx}`);      params.push(year); idx++; }

  const whereStr = where.join(' AND ');

  const count = await query(`SELECT COUNT(*) FROM invoices i JOIN students s ON s.id = i.student_id WHERE ${whereStr}`, params);
  const { rows } = await query(
    `SELECT i.id, i.term, i.year, i.total_amount, i.amount_paid, i.balance, i.status, i.due_date,
            s.id as student_id, s.adm_no, s.first_name, s.last_name,
            c.name as class_name, c.stream
     FROM invoices i
     JOIN students s ON s.id = i.student_id
     LEFT JOIN classes c ON c.id = s.class_id
     WHERE ${whereStr}
     ORDER BY i.status DESC, i.balance DESC
     LIMIT $${idx} OFFSET $${idx+1}`,
    [...params, limit, offset]
  );
  return paginate(res, rows, parseInt(count.rows[0].count), page, limit);
});

// ── GET /api/fees/summary — dashboard stats ───────────────────
router.get('/summary', isStaff, async (req, res) => {
  const { rows } = await query(
    `SELECT
      SUM(total_amount) as total_billed,
      SUM(amount_paid)  as total_collected,
      SUM(balance)      as total_outstanding,
      COUNT(*) FILTER (WHERE status = 'paid')    as fully_paid,
      COUNT(*) FILTER (WHERE status = 'partial') as partial,
      COUNT(*) FILTER (WHERE status = 'unpaid')  as unpaid,
      ROUND(SUM(amount_paid) / NULLIF(SUM(total_amount),0) * 100, 1) as collection_rate
     FROM invoices WHERE school_id = $1 AND term = 'Term 2' AND year = 2025`,
    [req.schoolId]
  );
  return ok(res, rows[0]);
});

// ── POST /api/fees/payments — record a payment ────────────────
router.post('/payments', isAccountant, async (req, res) => {
  const { studentId, amount, method, reference, phoneNumber, paymentDate, notes } = req.body;
  const missing = validateRequired(req.body, ['studentId', 'amount', 'method']);
  if (missing) return err(res, `Required: ${missing.join(', ')}`);
  if (isNaN(amount) || amount <= 0) return err(res, 'Amount must be a positive number');

  try {
    const result = await transaction(async (client) => {
      // Get student
      const { rows: stud } = await client.query(
        'SELECT id FROM students WHERE id = $1 AND school_id = $2', [studentId, req.schoolId]
      );
      if (!stud.length) throw new Error('STUDENT_NOT_FOUND');

      // Get current invoice
      const { rows: inv } = await client.query(
        "SELECT id, total_amount, amount_paid, balance FROM invoices WHERE student_id = $1 AND term = 'Term 2' AND year = 2025",
        [studentId]
      );
      if (!inv.length) throw new Error('NO_INVOICE');

      const invoice = inv[0];
      if (parseFloat(amount) > parseFloat(invoice.balance) + 0.01) {
        throw new Error(`Payment amount (${amount}) exceeds balance (${invoice.balance})`);
      }

      // Generate receipt number
      const { rows: cnt } = await client.query('SELECT COUNT(*) FROM payments WHERE school_id = $1', [req.schoolId]);
      const receiptNo = `RCP/${new Date().getFullYear()}/${String(parseInt(cnt[0].count)+1).padStart(5,'0')}`;

      // Insert payment
      const pid = uuidv4();
      await client.query(
        `INSERT INTO payments (id, school_id, student_id, invoice_id, amount, method, reference,
          phone_number, payment_date, received_by, notes, receipt_no)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [pid, req.schoolId, studentId, invoice.id, amount, method, reference||null,
         phoneNumber ? normalizePhone(phoneNumber) : null,
         paymentDate || new Date().toISOString().split('T')[0],
         req.user.id, notes||null, receiptNo]
      );

      // Update invoice
      const newPaid = parseFloat(invoice.amount_paid) + parseFloat(amount);
      await client.query(
        'UPDATE invoices SET amount_paid = $1, updated_at = NOW() WHERE id = $2',
        [newPaid, invoice.id]
      );

      return { paymentId: pid, receiptNo, newPaid };
    });

    await auditLog({ schoolId: req.schoolId, userId: req.user.id, action:'RECORD_PAYMENT', resource:'payments', resourceId: result.paymentId, details: { amount, method }, req });
    logger.info(`Payment recorded: KSh ${amount} for student ${studentId} — ${result.receiptNo}`);

    return created(res, result, `Payment of KSh ${amount} recorded. Receipt: ${result.receiptNo}`);
  } catch (e) {
    if (e.message === 'STUDENT_NOT_FOUND') return notFound(res, 'Student not found');
    if (e.message === 'NO_INVOICE') return err(res, 'No invoice found for this student for the current term');
    if (e.message.includes('exceeds balance')) return err(res, e.message);
    logger.error('payment error:', e.message);
    return serverErr(res, 'Payment recording failed');
  }
});

// ── GET /api/fees/payments/:studentId — payment history ───────
router.get('/payments/:studentId', isStaff, async (req, res) => {
  const { rows } = await query(
    `SELECT p.id, p.amount, p.method, p.reference, p.mpesa_receipt, p.payment_date,
            p.receipt_no, p.status, p.notes, u.name as received_by
     FROM payments p LEFT JOIN users u ON u.id = p.received_by
     WHERE p.student_id = $1 AND p.school_id = $2
     ORDER BY p.payment_date DESC, p.created_at DESC`,
    [req.params.studentId, req.schoolId]
  );
  return ok(res, rows);
});

// ── POST /api/fees/mpesa/stk — initiate M-Pesa STK push ───────
router.post('/mpesa/stk', isAccountant, async (req, res) => {
  const { phone, amount, studentId, accountRef } = req.body;
  const missing = validateRequired(req.body, ['phone', 'amount', 'studentId']);
  if (missing) return err(res, `Required: ${missing.join(', ')}`);

  try {
    const normalPhone = normalizePhone(phone).replace('+', '');
    const mpesaEnv    = process.env.MPESA_ENV || 'sandbox';
    const baseUrl     = mpesaEnv === 'production'
      ? 'https://api.safaricom.co.ke'
      : 'https://sandbox.safaricom.co.ke';

    // Get M-Pesa OAuth token
    const creds = Buffer.from(`${process.env.MPESA_CONSUMER_KEY}:${process.env.MPESA_CONSUMER_SECRET}`).toString('base64');
    const tokenRes = await axios.get(`${baseUrl}/oauth/v1/generate?grant_type=client_credentials`, {
      headers: { Authorization: `Basic ${creds}` },
      timeout: 10000,
    });
    const accessToken = tokenRes.data.access_token;

    // Build STK push
    const shortcode  = process.env.MPESA_SHORTCODE || '174379';
    const passkey    = process.env.MPESA_PASSKEY;
    const timestamp  = new Date().toISOString().replace(/[-:T.Z]/g,'').slice(0,14);
    const password   = Buffer.from(`${shortcode}${passkey}${timestamp}`).toString('base64');

    const stkRes = await axios.post(`${baseUrl}/mpesa/stkpush/v1/processrequest`, {
      BusinessShortCode: shortcode,
      Password:          password,
      Timestamp:         timestamp,
      TransactionType:   'CustomerPayBillOnline',
      Amount:            Math.ceil(amount),
      PartyA:            normalPhone,
      PartyB:            shortcode,
      PhoneNumber:       normalPhone,
      CallBackURL:       process.env.MPESA_CALLBACK_URL,
      AccountReference:  accountRef || studentId,
      TransactionDesc:   `School Fees Payment`,
    }, {
      headers: { Authorization: `Bearer ${accessToken}` },
      timeout: 15000,
    });

    // Record pending M-Pesa transaction
    const txnId = uuidv4();
    await query(
      `INSERT INTO mpesa_transactions (id, school_id, checkout_request_id, merchant_request_id, amount, phone_number, reference, student_id, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending')`,
      [txnId, req.schoolId, stkRes.data.CheckoutRequestID, stkRes.data.MerchantRequestID,
       amount, normalPhone, accountRef||studentId, studentId]
    );

    logger.info(`M-Pesa STK sent to ${normalPhone} — KSh ${amount} — ${stkRes.data.CheckoutRequestID}`);
    return ok(res, {
      checkoutRequestId: stkRes.data.CheckoutRequestID,
      customerMessage: stkRes.data.CustomerMessage,
    }, 'STK push sent. Customer will receive a prompt on their phone.');

  } catch (e) {
    const mpesaError = e.response?.data?.errorMessage || e.message;
    logger.error('M-Pesa STK error:', mpesaError);
    return err(res, `M-Pesa error: ${mpesaError}`, 502);
  }
});

// ── POST /api/fees/mpesa/callback — Daraja callback ───────────
router.post('/mpesa/callback', async (req, res) => {
  // Always respond 200 immediately to Safaricom
  res.json({ ResultCode: 0, ResultDesc: 'Success' });

  const body = req.body?.Body?.stkCallback;
  if (!body) return;

  const checkoutId = body.CheckoutRequestID;
  const resultCode = body.ResultCode;

  try {
    if (resultCode === 0) {
      // Successful payment
      const items = body.CallbackMetadata?.Item || [];
      const getItem = (name) => items.find(i => i.Name === name)?.Value;

      const receiptNo  = getItem('MpesaReceiptNumber');
      const amount     = getItem('Amount');
      const phone      = getItem('PhoneNumber');
      const txnDate    = getItem('TransactionDate');

      await query(
        `UPDATE mpesa_transactions SET
          status = 'success', result_code = $1, result_desc = $2,
          mpesa_receipt_no = $3, transaction_date = $4
         WHERE checkout_request_id = $5 RETURNING student_id, school_id, id`,
        [resultCode, body.ResultDesc, receiptNo, String(txnDate), checkoutId]
      );

      // Auto-record the payment
      const { rows } = await query(
        'SELECT student_id, school_id FROM mpesa_transactions WHERE checkout_request_id = $1', [checkoutId]
      );

      if (rows.length && amount) {
        const { student_id, school_id } = rows[0];
        const { rows: inv } = await query(
          "SELECT id FROM invoices WHERE student_id = $1 AND term = 'Term 2' AND year = 2025", [student_id]
        );
        if (inv.length) {
          const { rows: cnt } = await query('SELECT COUNT(*) FROM payments WHERE school_id = $1', [school_id]);
          const rNo = `RCP/${new Date().getFullYear()}/${String(parseInt(cnt[0].count)+1).padStart(5,'0')}`;
          await query(
            `INSERT INTO payments (id, school_id, student_id, invoice_id, amount, method, mpesa_receipt, phone_number, receipt_no, status)
             VALUES ($1,$2,$3,$4,$5,'mpesa',$6,$7,$8,'confirmed')`,
            [uuidv4(), school_id, student_id, inv[0].id, amount, receiptNo, String(phone), rNo]
          );
          await query(
            'UPDATE invoices SET amount_paid = amount_paid + $1, updated_at = NOW() WHERE id = $2',
            [amount, inv[0].id]
          );
          logger.info(`M-Pesa auto-confirmed: KSh ${amount} — ${receiptNo}`);
        }
      }
    } else {
      await query(
        'UPDATE mpesa_transactions SET status = $1, result_code = $2, result_desc = $3 WHERE checkout_request_id = $4',
        ['failed', resultCode, body.ResultDesc, checkoutId]
      );
      logger.warn(`M-Pesa payment failed: ${body.ResultDesc} — ${checkoutId}`);
    }
  } catch (e) {
    logger.error('M-Pesa callback error:', e.message);
  }
});

module.exports = router;
