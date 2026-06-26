'use strict';
// Thin wrapper — delegates to scripts/migrate.js logic but exports a function
// so server.js can call migrate() programmatically on first boot

require('dotenv').config();
const { Pool } = require('pg');
const fs   = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const logger = require('../utils/logger');

async function migrate() {
  const pool = new Pool({
    host:     process.env.DB_HOST     || 'localhost',
    port:     parseInt(process.env.DB_PORT) || 5432,
    database: process.env.DB_NAME     || 'schoolos_kenya',
    user:     process.env.DB_USER     || 'schoolos_user',
    password: process.env.DB_PASSWORD || '',
    ssl:      process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
  });

  const schemaPath = path.join(process.cwd(), 'scripts', 'schema.sql');
  if (!fs.existsSync(schemaPath)) {
    throw new Error(`schema.sql not found at ${schemaPath}`);
  }

  const schema = fs.readFileSync(schemaPath, 'utf8');
  const client = await pool.connect();

  try {
    logger.info('Running schema.sql...');
    await client.query(schema);
    logger.info('✅ Schema applied');

    // Seed demo data
    const { rows } = await client.query("SELECT id FROM schools WHERE code='GVA/001/2024' LIMIT 1");
    if (!rows.length) {
      logger.info('Seeding demo data...');
      await seedDemo(client);
      logger.info('✅ Demo data seeded');
    }
  } finally {
    client.release();
    await pool.end();
  }
}

async function seedDemo(client) {
  const ROUNDS = parseInt(process.env.BCRYPT_ROUNDS) || 12;
  const schoolId = uuidv4();

  await client.query(`
    INSERT INTO schools (id,name,code,type,curriculum,county,subcounty,phone,email,principal,motto,plan,plan_expiry)
    VALUES ($1,'Green Valley Academy','GVA/001/2024','Secondary School','CBC','Kiambu County','Thika Sub-County',
    '+254712345678','admin@greenvalley.ac.ke','Dr. Mary Wanjiku','Excellence Through Learning','standard','2025-12-31')`,
    [schoolId]);

  const users = [
    { name:'Admin User',       email:'admin@greenvalley.ac.ke',     pass:'admin123',     role:'admin' },
    { name:'Mr. James Otieno', email:'teacher@greenvalley.ac.ke',   pass:'teacher123',   role:'teacher' },
    { name:'Dr. Mary Wanjiku', email:'principal@greenvalley.ac.ke', pass:'principal123', role:'principal' },
    { name:'Mrs. Grace Mwangi',email:'accounts@greenvalley.ac.ke',  pass:'accounts123',  role:'accountant' },
    { name:'Mr. Peter Kamau',  email:'parent@gmail.com',            pass:'parent123',    role:'parent' },
  ];

  for (const u of users) {
    const hash = await bcrypt.hash(u.pass, ROUNDS);
    await client.query(
      'INSERT INTO users (id,school_id,name,email,password_hash,role) VALUES ($1,$2,$3,$4,$5,$6)',
      [uuidv4(), schoolId, u.name, u.email, hash, u.role]
    );
  }

  // Classes
  const classMap = {};
  const classes = [
    ['Grade 7','JSS1','JSS'],['Grade 8','JSS2','JSS'],['Grade 9','JSS3','JSS'],
    ['Form 1','A','Senior'],['Form 1','B','Senior'],['Form 2','A','Senior'],
    ['Form 3','A','Senior'],['Form 4','A','Senior'],
  ];
  for (const [name, stream, level] of classes) {
    const id = uuidv4();
    classMap[`${name}_${stream}`] = id;
    await client.query(
      'INSERT INTO classes (id,school_id,name,stream,level,capacity) VALUES ($1,$2,$3,$4,$5,45)',
      [id, schoolId, name, stream, level]
    );
  }

  // Fee structures
  for (const [item,level,t1,t2,t3] of [
    ['Tuition Fee','JSS (Grade 7-9)',8000,8000,8000],
    ['Tuition Fee','Senior (Form 1-4)',12000,12000,12000],
    ['Activity Fee','All Levels',1500,1500,1500],
    ['Library Fee','All Levels',500,500,500],
    ['ICT Fee','All Levels',1000,1000,1000],
  ]) {
    await client.query(
      'INSERT INTO fee_structures (id,school_id,item,level,term_1,term_2,term_3) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [uuidv4(),schoolId,item,level,t1,t2,t3]
    );
  }

  // Terms
  for (const [name,yr,no,s,e,cur] of [
    ['Term 1 2025',2025,1,'2025-01-06','2025-04-04',false],
    ['Term 2 2025',2025,2,'2025-04-28','2025-08-01',true],
    ['Term 3 2025',2025,3,'2025-09-01','2025-11-21',false],
  ]) {
    await client.query(
      'INSERT INTO terms (id,school_id,name,year,term_no,start_date,end_date,is_current) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [uuidv4(),schoolId,name,yr,no,s,e,cur]
    );
  }

  // 10 demo students
  const fNames = ['John','Mary','James','Grace','Peter','Faith','David','Mercy','Samuel','Joy'];
  const lNames = ['Kamau','Wanjiku','Otieno','Achieng','Mwangi','Njeri','Kiptoo','Mutua','Kimani','Waweru'];
  const clsKeys = Object.keys(classMap);
  for (let i = 0; i < 10; i++) {
    const sid = uuidv4();
    const fn = fNames[i], ln = lNames[i];
    const clsId = classMap[clsKeys[i % clsKeys.length]];
    const isSenior = clsKeys[i % clsKeys.length].includes('Form');
    const fee = isSenior ? 15000 : 11000;
    const paid = Math.min(Math.floor(Math.random() * fee * 1.2), fee);
    await client.query(
      'INSERT INTO students (id,school_id,adm_no,first_name,last_name,gender,class_id,stream) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [sid,schoolId,`GVA/2025/${String(i+1).padStart(3,'0')}`,fn,ln,i%2===0?'Male':'Female',clsId,'A']
    );
    await client.query(
      'INSERT INTO guardians (id,student_id,school_id,name,relationship,phone) VALUES ($1,$2,$3,$4,$5,$6)',
      [uuidv4(),sid,schoolId,`${fNames[(i+5)%10]} ${ln}`,'Parent',`+25471200${String(i).padStart(4,'0')}`]
    );
    await client.query(
      'INSERT INTO invoices (id,school_id,student_id,term,year,total_amount,amount_paid,due_date) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [uuidv4(),schoolId,sid,'Term 2',2025,fee,paid,'2025-06-30']
    );
  }

  logger.info('  ✅ Green Valley Academy demo school ready');
  logger.info('  📧 admin@greenvalley.ac.ke / admin123');
  logger.info('  📧 teacher@greenvalley.ac.ke / teacher123');
  logger.info('  📧 principal@greenvalley.ac.ke / principal123');
  logger.info('  📧 accounts@greenvalley.ac.ke / accounts123');
  logger.info('  📧 parent@gmail.com / parent123');
}

module.exports = { migrate };
