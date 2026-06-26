'use strict';
const express = require('express');
const axios   = require('axios');
const router  = express.Router();
const { authenticate, isTeacher } = require('../middleware/auth');
const { ok, err, serverErr, auditLog } = require('../utils/helpers');
const logger  = require('../utils/logger');

router.use(authenticate, isTeacher);

const AI_MODEL   = process.env.AI_MODEL   || 'claude-sonnet-4-20250514';
const API_KEY    = process.env.ANTHROPIC_API_KEY;

async function callClaude(systemPrompt, userPrompt) {
  if (!API_KEY || API_KEY === 'your_anthropic_api_key') {
    throw new Error('ANTHROPIC_API_KEY not configured in .env');
  }
  const res = await axios.post(
    'https://api.anthropic.com/v1/messages',
    {
      model: AI_MODEL, max_tokens: 2048,
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
    },
    {
      headers: { 'x-api-key': API_KEY, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
      timeout: 60000,
    }
  );
  return res.data.content?.[0]?.text || '';
}

// ── POST /api/ai/exam ─────────────────────────────────────────
router.post('/exam', async (req, res) => {
  const { subject, grade, questionCount, questionType, topics, instructions } = req.body;
  if (!subject || !grade) return err(res, 'subject and grade are required');
  try {
    const system = `You are a highly experienced Kenyan school teacher and curriculum specialist with deep knowledge of the CBC (Competency Based Curriculum) and KNEC examination guidelines. You write clear, educationally sound, and age-appropriate examination papers.`;
    const prompt = `Write a complete examination paper for:
Subject: ${subject}
Grade/Form: ${grade}
Number of Questions: ${questionCount || 20}
Question Types: ${questionType || 'Mixed (MCQ + Structured)'}
${topics ? `Topics: ${topics}` : ''}
${instructions ? `Additional Instructions: ${instructions}` : ''}

Format the paper professionally with:
1. School name header, subject, class, duration, date, and instructions section
2. Clearly numbered questions with mark allocations in brackets
3. Mix of difficulty (easy/medium/hard)
4. Follow Kenya CBC/KCSE format appropriate for the grade level
5. Total marks clearly shown

Do not include an answer key — this is the student copy.`;

    const result = await callClaude(system, prompt);
    await auditLog({ schoolId: req.schoolId, userId: req.user.id, action:'AI_GENERATE_EXAM', resource:'ai', details: { subject, grade }, req });
    return ok(res, { content: result });
  } catch (e) {
    logger.error('AI exam error:', e.message);
    if (e.message.includes('not configured')) return err(res, e.message, 503);
    return serverErr(res, 'AI generation failed');
  }
});

// ── POST /api/ai/lesson-plan ──────────────────────────────────
router.post('/lesson-plan', async (req, res) => {
  const { subject, grade, topic, duration, objectives } = req.body;
  if (!subject || !topic) return err(res, 'subject and topic are required');
  try {
    const system = `You are an expert Kenyan teacher and CBC curriculum specialist. You write detailed, learner-centered lesson plans following the Kenya Institute of Curriculum Development (KICD) format.`;
    const prompt = `Create a detailed CBC lesson plan:
Subject: ${subject}
Grade/Class: ${grade || 'Grade 8'}
Topic: ${topic}
Duration: ${duration || 40} minutes
${objectives ? `Key Learning Outcomes: ${objectives}` : ''}

Include ALL sections:
1. Lesson Information (subject, grade, topic, duration, date)
2. Core Competencies & Values addressed
3. Learning Outcomes (3 specific, measurable outcomes)
4. Key Vocabulary
5. Materials & Resources needed
6. Lesson Procedure:
   - Introduction / Warm-up (5 mins)
   - Main Learning Activities (step by step with timing)
   - Group/Pair Collaborative Activity
   - Individual Practice
   - Assessment activity
   - Closure / Summary
7. Homework / Extended Learning
8. Differentiation strategies (for advanced and struggling learners)
9. Formative Assessment notes`;

    const result = await callClaude(system, prompt);
    await auditLog({ schoolId: req.schoolId, userId: req.user.id, action:'AI_LESSON_PLAN', resource:'ai', details: { subject, topic }, req });
    return ok(res, { content: result });
  } catch (e) {
    logger.error('AI lesson plan error:', e.message);
    if (e.message.includes('not configured')) return err(res, e.message, 503);
    return serverErr(res, 'AI generation failed');
  }
});

// ── POST /api/ai/report-comment ───────────────────────────────
router.post('/report-comment', async (req, res) => {
  const { studentName, performanceLevel, strengths, weaknesses, gender } = req.body;
  if (!studentName) return err(res, 'studentName is required');
  try {
    const system = `You are a professional Kenyan school teacher writing report card comments. Your comments are professional, positive, constructive, specific, and follow CBC rubric levels.`;
    const prompt = `Write a professional CBC report card comment for:
Student Name: ${studentName}
Gender: ${gender || 'the student'}
Performance Level: ${performanceLevel || 'Meets Expectation (ME — Level 3)'}
${strengths ? `Observed Strengths: ${strengths}` : ''}
${weaknesses ? `Areas for Improvement: ${weaknesses}` : ''}

Requirements:
- Exactly 2–3 sentences
- Professional, warm, encouraging tone
- Reference specific competencies or behaviors
- Give one actionable improvement suggestion
- End with genuine encouragement for next term
- Do NOT use generic phrases like "good student" or "works hard"
- Appropriate for a Kenyan CBC school report card
- Do NOT include the student's name more than once`;

    const result = await callClaude(system, prompt);
    await auditLog({ schoolId: req.schoolId, userId: req.user.id, action:'AI_REPORT_COMMENT', resource:'ai', req });
    return ok(res, { content: result });
  } catch (e) {
    logger.error('AI comment error:', e.message);
    if (e.message.includes('not configured')) return err(res, e.message, 503);
    return serverErr(res, 'AI generation failed');
  }
});

// ── POST /api/ai/marking-scheme ───────────────────────────────
router.post('/marking-scheme', async (req, res) => {
  const { subjectGrade, questions } = req.body;
  if (!questions) return err(res, 'questions are required');
  try {
    const system = `You are a senior Kenyan examiner with deep knowledge of KNEC marking guidelines and CBC assessment rubrics.`;
    const prompt = `Create a comprehensive marking scheme for the following exam:
${subjectGrade ? `Subject/Grade: ${subjectGrade}` : ''}

Questions:
${questions}

For each question provide:
1. Full model answer(s) with all acceptable alternatives
2. Mark allocation breakdown (e.g., 1 mark per correct step)
3. Common mistakes to watch out for
4. Marking notes for the examiner

Follow KNEC marking conventions. Be precise and unambiguous. Total marks must match the exam.`;

    const result = await callClaude(system, prompt);
    await auditLog({ schoolId: req.schoolId, userId: req.user.id, action:'AI_MARKING_SCHEME', resource:'ai', req });
    return ok(res, { content: result });
  } catch (e) {
    logger.error('AI marking scheme error:', e.message);
    if (e.message.includes('not configured')) return err(res, e.message, 503);
    return serverErr(res, 'AI generation failed');
  }
});

module.exports = router;
