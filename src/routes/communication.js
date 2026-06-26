'use strict';
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const axios   = require('axios');
const router  = express.Router();
const { query } = require('../db/pool');
const { authenticate, isStaff, isAdmin } = require('../middleware/auth');
const { ok, created, err, serverErr, auditLog, validateRequired, normalizePhone } = require('../utils/helpers');
const logger = require('../utils/logger');

router.use(authenticate);

// ── Resolve recipient group → phone list ──────────────────────
async function resolveRecipients(group, schoolId) {
  const queries = {
    'All Parents':   `SELECT DISTINCT g.phone FROM guardians g JOIN students s ON s.id=g.student_id WHERE s.school_id=$1 AND s.status='active' AND g.is_primary=TRUE`,
    'All Teachers':  `SELECT phone FROM employees WHERE school_id=$1 AND role='Teacher' AND status='active' AND phone IS NOT NULL`,
    'All Staff':     `SELECT phone FROM employees WHERE school_id=$1 AND status='active' AND phone IS NOT NULL`,
    'Fee Defaulters':`SELECT DISTINCT g.phone FROM guardians g JOIN students s ON s.id=g.student_id JOIN invoices i ON i.student_id=s.id WHERE s.school_id=$1 AND i.status!='paid' AND g.is_primary=TRUE`,
  };
  const sql = queries[group] || queries['All Parents'];
  const { rows } = await query(sql, [schoolId]);
  return rows.map(r => normalizePhone(r.phone)).filter(Boolean);
}

// ── Africa's Talking SMS sender ───────────────────────────────
async function sendSMS(phones, message) {
  const apiKey   = process.env.AT_API_KEY;
  const username = process.env.AT_USERNAME || 'sandbox';
  const senderId = process.env.AT_SENDER_ID || 'SchoolOS';

  if (!apiKey || apiKey === 'your_africastalking_key') {
    // Simulation mode for dev
    logger.info(`[SIM] SMS to ${phones.length} recipients: "${message.substring(0,50)}..."`);
    return { sent: phones.length, failed: 0, simulated: true };
  }

  const baseUrl = username === 'sandbox'
    ? 'https://api.sandbox.africastalking.com/version1/messaging'
    : 'https://api.africastalking.com/version1/messaging';

  try {
    const resp = await axios.post(baseUrl,
      new URLSearchParams({
        username, to: phones.join(','), message,
        from: senderId, bulkSMSMode: '1',
      }).toString(),
      { headers: { apiKey, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 30000 }
    );
    const result = resp.data?.SMSMessageData?.Recipients || [];
    const sent   = result.filter(r => r.status === 'Success').length;
    return { sent, failed: result.length - sent };
  } catch (e) {
    logger.error('SMS send error:', e.message);
    return { sent: 0, failed: phones.length, error: e.message };
  }
}

// ── GET /api/communications — history ─────────────────────────
router.get('/', isStaff, async (req, res) => {
  const { rows } = await query(
    `SELECT m.*, u.name as sent_by_name FROM messages m
     LEFT JOIN users u ON u.id = m.sent_by
     WHERE m.school_id = $1 ORDER BY m.created_at DESC LIMIT 50`,
    [req.schoolId]
  );
  return ok(res, rows);
});

// ── POST /api/communications/send ─────────────────────────────
router.post('/send', isStaff, async (req, res) => {
  const { channel, recipientGroup, body, subject, scheduledAt } = req.body;
  const missing = validateRequired(req.body, ['channel', 'recipientGroup', 'body']);
  if (missing) return err(res, `Required: ${missing.join(', ')}`);

  try {
    const phones = await resolveRecipients(recipientGroup, req.schoolId);
    if (!phones.length) return err(res, 'No recipients found for this group');

    let sendResult = { sent: 0, failed: 0 };

    if (!scheduledAt) {
      if (channel === 'sms') {
        sendResult = await sendSMS(phones, body);
      } else if (channel === 'whatsapp') {
        logger.info(`[WhatsApp] ${phones.length} recipients — body: ${body.substring(0,50)}`);
        sendResult = { sent: phones.length, failed: 0, simulated: true };
      } else if (channel === 'email') {
        logger.info(`[Email] ${phones.length} recipients — subject: ${subject}`);
        sendResult = { sent: phones.length, failed: 0, simulated: true };
      }
    }

    const { rows } = await query(
      `INSERT INTO messages (id, school_id, sent_by, channel, recipient_group, subject, body,
        total_count, sent_count, failed_count, status, scheduled_at, sent_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [uuidv4(), req.schoolId, req.user.id, channel, recipientGroup,
       subject||null, body, phones.length,
       scheduledAt ? 0 : sendResult.sent,
       scheduledAt ? 0 : sendResult.failed,
       scheduledAt ? 'scheduled' : 'sent',
       scheduledAt||null, scheduledAt ? null : new Date().toISOString()]
    );

    await auditLog({ schoolId: req.schoolId, userId: req.user.id, action:'SEND_MESSAGE', resource:'communications', details: { channel, recipientGroup, count: phones.length }, req });
    logger.info(`Message sent: ${channel} to ${phones.length} ${recipientGroup}`);

    return created(res, rows[0],
      scheduledAt
        ? `Message scheduled for ${scheduledAt}`
        : `Message sent to ${sendResult.sent} of ${phones.length} recipients`
    );
  } catch (e) {
    logger.error('send message error:', e.message);
    return serverErr(res, 'Failed to send message');
  }
});

// ── GET /api/communications/templates ─────────────────────────
router.get('/templates', isStaff, async (req, res) => {
  const templates = [
    { id: 1, title: 'Fee Reminder', channel: 'sms', body: 'Dear Parent, this is a reminder that school fees for Term 2 are due by 30th June 2025. Balance: KSh [AMOUNT]. Paybill: 123456, Acc: [ADM_NO]. Thank you.' },
    { id: 2, title: 'Exam Notice', channel: 'sms', body: 'Dear Parent, end of term exams begin [DATE]. Please ensure your child reports by 7:00 AM with all required stationery. Regards, [SCHOOL_NAME].' },
    { id: 3, title: 'Event Notice', channel: 'sms', body: 'Dear Parent, we invite you to [EVENT_NAME] on [DATE] at [TIME] at [VENUE]. RSVP to the school office. Regards, [SCHOOL_NAME].' },
    { id: 4, title: 'Low Attendance Alert', channel: 'sms', body: 'Dear Parent, [STUDENT_NAME] was absent on [DATE] without notice. Please contact the school office. Tel: [PHONE].' },
    { id: 5, title: 'Report Card Ready', channel: 'sms', body: 'Dear Parent, [STUDENT_NAME]\'s Term 2 2025 report card is ready. Please collect it from the school on [DATE] between 8AM–4PM.' },
    { id: 6, title: 'Staff Meeting', channel: 'email', subject: 'Staff Meeting Notice', body: 'Dear Staff, there will be a mandatory staff meeting on [DATE] at [TIME] in the boardroom. Agenda: [AGENDA]. Regards, School Management.' },
  ];
  return ok(res, templates);
});

// ── GET /api/communications/notifications ─────────────────────
router.get('/notifications', authenticate, async (req, res) => {
  const { rows } = await query(
    `SELECT * FROM notifications WHERE school_id = $1 AND (user_id = $2 OR user_id IS NULL)
     ORDER BY created_at DESC LIMIT 30`,
    [req.schoolId, req.user.id]
  );
  return ok(res, rows);
});

// ── PATCH /api/communications/notifications/:id/read ──────────
router.patch('/notifications/:id/read', authenticate, async (req, res) => {
  await query(
    'UPDATE notifications SET is_read = TRUE WHERE id = $1 AND school_id = $2',
    [req.params.id, req.schoolId]
  );
  return ok(res, {}, 'Notification marked as read');
});

module.exports = router;
