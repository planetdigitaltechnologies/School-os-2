'use strict';
// ╔══════════════════════════════════════════════════════════════╗
// ║   SCHOOL OS KENYA — Database Migration & Seed Runner         ║
// ║   Usage: node scripts/migrate.js                             ║
// ╚══════════════════════════════════════════════════════════════╝

require('dotenv').config();
const { Pool } = require('pg');
const fs   = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');

const pool = new Pool({
  host:     process.env.DB_HOST     || 'localhost',
  port:     parseInt(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME     || 'schoolos_kenya',
  user:     process.env.DB_USER     || 'schoolos_user',
  password: process.env.DB_PASSWORD || '',
  ssl:      process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
});

const ROUNDS = parseInt(process.env.BCRYPT_ROUNDS) || 12;
const log = (m) => console.log(`  ${m}`);
const ok  = (m) => console.log(`  ✅ ${m}`);
const err = (m) => console.error(`  ❌ ${m}`);

async function runMigration() {
  console.log('\n🔧 School OS Kenya — Database Migration');
  console.log('═'.repeat(50));

  const schemaPath = path.join(__dirname, 'schema.sql');
  const schema = fs.readFileSync(schemaPath, 'utf8');

  const client = await pool.connect();
  try {
    log('Running schema.sql ...');
    await client.query(schema);
    ok('Schema applied — all tables, indexes, triggers created');
  } finally {
    client.release();
  }
}

async function runSeed() {
  console.log('\n🌱 Seeding demo data...');
  console.log('─'.repeat(50));

  const client = await pool.connect();
  try {
    // ── Check if already seeded ─────────────────────────────
    const { rows } = await client.query("SELECT id FROM schools WHERE code = 'GVA/001/2024' LIMIT 1");
    if (rows.length) {
      log('Demo data already exists — skipping seed. (Drop tables to re-seed)');
      return;
    }

    await client.query('BEGIN');

    // ── 1. School ───────────────────────────────────────────
    const schoolId = uuidv4();
    await client.query(`
      INSERT INTO schools (id, name, code, type, curriculum, county, subcounty, phone, email, principal, motto, plan, plan_expiry, max_students)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [schoolId, 'Green Valley Academy', 'GVA/001/2024', 'Secondary School', 'CBC',
       'Kiambu County', 'Thika Sub-County', '+254712345678',
       'admin@greenvalley.ac.ke', 'Dr. Mary Wanjiku',
       'Excellence Through Learning', 'standard', '2025-12-31', 1000]);
    ok(`School: Green Valley Academy (id=${schoolId})`);

    // ── 2. Users ────────────────────────────────────────────
    const USERS = [
      { name:'Admin User',         email:'admin@greenvalley.ac.ke',     pass:'admin123',     role:'admin' },
      { name:'Mr. James Otieno',   email:'teacher@greenvalley.ac.ke',   pass:'teacher123',   role:'teacher' },
      { name:'Dr. Mary Wanjiku',   email:'principal@greenvalley.ac.ke', pass:'principal123', role:'principal' },
      { name:'Mrs. Grace Mwangi',  email:'accounts@greenvalley.ac.ke',  pass:'accounts123',  role:'accountant' },
      { name:'Mr. Peter Kamau',    email:'parent@gmail.com',            pass:'parent123',    role:'parent' },
    ];
    const userIds = {};
    for (const u of USERS) {
      const id = uuidv4();
      const hash = await bcrypt.hash(u.pass, ROUNDS);
      await client.query(
        'INSERT INTO users (id, school_id, name, email, password_hash, role) VALUES ($1,$2,$3,$4,$5,$6)',
        [id, schoolId, u.name, u.email, hash, u.role]
      );
      userIds[u.role] = id;
      log(`User: ${u.email} / ${u.pass} [${u.role}]`);
    }

    // ── 3. Classes ──────────────────────────────────────────
    const CLASSES = [
      { name:'Grade 7', stream:'JSS1', level:'JSS',    teacherId: userIds.teacher },
      { name:'Grade 8', stream:'JSS2', level:'JSS',    teacherId: userIds.teacher },
      { name:'Grade 9', stream:'JSS3', level:'JSS',    teacherId: null },
      { name:'Form 1',  stream:'A',    level:'Senior', teacherId: null },
      { name:'Form 1',  stream:'B',    level:'Senior', teacherId: null },
      { name:'Form 2',  stream:'A',    level:'Senior', teacherId: null },
      { name:'Form 3',  stream:'A',    level:'Senior', teacherId: null },
      { name:'Form 4',  stream:'A',    level:'Senior', teacherId: null },
    ];
    const classIds = {};
    for (const c of CLASSES) {
      const id = uuidv4();
      classIds[`${c.name}_${c.stream}`] = id;
      await client.query(
        'INSERT INTO classes (id, school_id, name, stream, level, teacher_id, capacity) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [id, schoolId, c.name, c.stream, c.level, c.teacherId, 45]
      );
    }
    ok(`${CLASSES.length} classes created`);

    // ── 4. Subjects ─────────────────────────────────────────
    const SUBJECTS = [
      { code:'MAT', name:'Mathematics',          level:'All Levels', periods:6 },
      { code:'ENG', name:'English',              level:'All Levels', periods:6 },
      { code:'KSW', name:'Kiswahili',            level:'All Levels', periods:5 },
      { code:'SCI', name:'Integrated Science',   level:'JSS',        periods:5 },
      { code:'SST', name:'Social Studies',       level:'JSS',        periods:4 },
      { code:'PHY', name:'Physics',              level:'Senior',     periods:4 },
      { code:'CHE', name:'Chemistry',            level:'Senior',     periods:4 },
      { code:'BIO', name:'Biology',              level:'Senior',     periods:4 },
      { code:'HIS', name:'History & Government', level:'Senior',     periods:3 },
      { code:'GEO', name:'Geography',            level:'Senior',     periods:3 },
      { code:'CRE', name:'CRE',                 level:'All Levels', periods:3 },
      { code:'ICT', name:'Computer Studies',     level:'Senior',     periods:3 },
      { code:'AGR', name:'Agriculture',          level:'Senior',     periods:3 },
    ];
    for (const s of SUBJECTS) {
      await client.query(
        'INSERT INTO subjects (id, school_id, code, name, level, teacher_id, periods_per_week) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [uuidv4(), schoolId, s.code, s.name, s.level, userIds.teacher, s.periods]
      );
    }
    ok(`${SUBJECTS.length} subjects created`);

    // ── 5. Terms ────────────────────────────────────────────
    await client.query(`
      INSERT INTO terms (id, school_id, name, year, term_no, start_date, end_date, is_current) VALUES
      ($1,$2,'Term 1 2025',2025,1,'2025-01-06','2025-04-04',false),
      ($3,$4,'Term 2 2025',2025,2,'2025-04-28','2025-08-01',true),
      ($5,$6,'Term 3 2025',2025,3,'2025-09-01','2025-11-21',false)`,
      [uuidv4(),schoolId, uuidv4(),schoolId, uuidv4(),schoolId]);
    ok('3 academic terms created (Term 2 2025 active)');

    // ── 6. Fee structures ───────────────────────────────────
    const FEE_ITEMS = [
      ['Tuition Fee',  'JSS (Grade 7-9)',    8000, 8000, 8000],
      ['Tuition Fee',  'Senior (Form 1-4)', 12000,12000,12000],
      ['Activity Fee', 'All Levels',         1500, 1500, 1500],
      ['Library Fee',  'All Levels',          500,  500,  500],
      ['ICT Fee',      'All Levels',         1000, 1000, 1000],
      ['Boarding Fee', 'Boarders',          15000,15000,15000],
    ];
    for (const [item, level, t1, t2, t3] of FEE_ITEMS) {
      await client.query(
        'INSERT INTO fee_structures (id, school_id, item, level, term_1, term_2, term_3) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [uuidv4(), schoolId, item, level, t1, t2, t3]
      );
    }
    ok('Fee structures seeded');

    // ── 7. Students (20 demo) ────────────────────────────────
    const FNAMES = ['John','Mary','James','Grace','Peter','Faith','David','Mercy','Samuel','Joy','Daniel','Patience','Michael','Esther','Joseph','Ruth','Joshua','Miriam','Elijah','Sharon'];
    const LNAMES = ['Kamau','Wanjiku','Otieno','Achieng','Mwangi','Njeri','Kiptoo','Mutua','Kimani','Waweru'];
    const classKeys = Object.keys(classIds);

    for (let i = 0; i < 20; i++) {
      const sid = uuidv4();
      const fn = FNAMES[i], ln = LNAMES[i % LNAMES.length];
      const admNo = `GVA/${new Date().getFullYear()}/${String(1001+i).padStart(3,'0')}`;
      const clsKey = classKeys[i % classKeys.length];
      const clsId  = classIds[clsKey];
      const isSenior = clsKey.includes('Form');
      const termFee = (isSenior ? 13500 : 10000);
      const paid    = Math.floor(Math.random() * termFee * 1.2);
      const actualPaid = Math.min(paid, termFee);

      await client.query(
        `INSERT INTO students (id, school_id, adm_no, first_name, last_name, gender, class_id, stream, admission_date)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [sid, schoolId, admNo, fn, ln, i%2===0?'Male':'Female', clsId, 'A', new Date().toISOString().split('T')[0]]
      );

      // Guardian
      await client.query(
        `INSERT INTO guardians (id, student_id, school_id, name, relationship, phone, is_primary)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [uuidv4(), sid, schoolId, `${FNAMES[(i+5)%20]} ${ln}`, 'Parent', `+254712${String(100000+i).padStart(6,'0')}`, true]
      );

      // Invoice + payment
      await client.query(
        `INSERT INTO invoices (id, school_id, student_id, term, year, total_amount, amount_paid, due_date)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [uuidv4(), schoolId, sid, 'Term 2', 2025, termFee, actualPaid, '2025-06-30']
      );

      if (actualPaid > 0) {
        await client.query(
          `INSERT INTO payments (id, school_id, student_id, amount, method, reference, payment_date, receipt_no)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [uuidv4(), schoolId, sid, actualPaid, 'mpesa',
           `QJ${Math.random().toString(36).substr(2,8).toUpperCase()}`,
           new Date().toISOString().split('T')[0],
           `RCP/2025/${String(i+1).padStart(5,'0')}`]
        );
      }
    }
    ok('20 demo students created with invoices & payments');

    // ── 8. Employees ─────────────────────────────────────────
    const ROLES   = ['Teacher','Teacher','Teacher','Deputy Principal','Accountant','Secretary','Librarian','Support Staff'];
    const DEPTS   = ['Mathematics','Sciences','Languages','Administration','Finance','Administration','Library','Maintenance'];
    const SALARIES= [45000,50000,48000,65000,55000,40000,42000,35000];
    for (let i = 0; i < 8; i++) {
      await client.query(
        `INSERT INTO employees (id, school_id, staff_id, first_name, last_name, role, department, phone, basic_salary, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [uuidv4(), schoolId, `GVA/STAFF/${String(i+1).padStart(3,'0')}`,
         FNAMES[i+10], LNAMES[i % LNAMES.length],
         ROLES[i], DEPTS[i],
         `+254712${String(200000+i).padStart(6,'0')}`,
         SALARIES[i], 'active']
      );
    }
    ok('8 demo staff members created');

    // ── 9. Events ────────────────────────────────────────────
    await client.query(`
      INSERT INTO events (id, school_id, title, event_date, type, description) VALUES
      ($1,$2,'Term 2 Fees Deadline','2025-06-30','finance','All outstanding fees must be cleared by this date.'),
      ($3,$4,'End of Term Exams Begin','2025-07-07','academic','Term 2 examinations commence for all classes.'),
      ($5,$6,'Term 2 Closing Day','2025-07-25','general','Last day of Term 2. Students to clear their lockers.'),
      ($7,$8,'Term 3 Opening Day','2025-09-01','general','Term 3 begins. All students must report by 7:00 AM.')`,
      [uuidv4(),schoolId, uuidv4(),schoolId, uuidv4(),schoolId, uuidv4(),schoolId]);
    ok('Upcoming events seeded');

    // ── 10. Notifications ────────────────────────────────────
    await client.query(`
      INSERT INTO notifications (id, school_id, user_id, type, title, message) VALUES
      ($1,$2,$3,'fee','Fee Deadline Approaching','Term 2 fees deadline is 30th June 2025. Several students have outstanding balances.'),
      ($4,$5,$6,'system','Database Ready','School OS Kenya PostgreSQL database initialized successfully. All modules active.')`,
      [uuidv4(), schoolId, userIds.admin,
       uuidv4(), schoolId, userIds.admin]);
    ok('Notifications seeded');

    await client.query('COMMIT');
    console.log('\n✅ Seed complete!');
    console.log('═'.repeat(50));
    console.log('  🏫 School: Green Valley Academy');
    console.log('  📧 admin@greenvalley.ac.ke       / admin123');
    console.log('  📧 teacher@greenvalley.ac.ke     / teacher123');
    console.log('  📧 principal@greenvalley.ac.ke   / principal123');
    console.log('  📧 accounts@greenvalley.ac.ke    / accounts123');
    console.log('  📧 parent@gmail.com              / parent123');
    console.log('═'.repeat(50));
  } catch (e) {
    await client.query('ROLLBACK');
    err(`Seed failed: ${e.message}`);
    throw e;
  } finally {
    client.release();
  }
}

async function main() {
  try {
    await runMigration();
    await runSeed();
  } catch(e) {
    console.error('\n❌ Migration failed:', e.message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

main();
