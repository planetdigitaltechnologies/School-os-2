-- ╔══════════════════════════════════════════════════════════════╗
-- ║      SCHOOL OS KENYA — POSTGRESQL COMPLETE SCHEMA           ║
-- ║  Run: psql -U schoolos_user -d schoolos_kenya -f schema.sql ║
-- ╚══════════════════════════════════════════════════════════════╝

-- Extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "pg_trgm"; -- for fast text search

-- ════════════════════════════════════════════════════════════
-- ENUMS
-- ════════════════════════════════════════════════════════════
DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('super_admin','admin','principal','teacher','accountant','parent','student');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE gender_type AS ENUM ('Male','Female','Other');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE student_status AS ENUM ('active','inactive','transferred','graduated','suspended');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE admission_status AS ENUM ('pending','approved','rejected','waitlisted');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE attendance_status AS ENUM ('present','absent','late','excused');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE session_type AS ENUM ('morning','afternoon','full_day');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE payment_method AS ENUM ('mpesa','cash','bank','cheque','waiver');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE payment_status AS ENUM ('pending','confirmed','failed','reversed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE invoice_status AS ENUM ('paid','partial','unpaid','waived','overdue');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE leave_status AS ENUM ('pending','approved','rejected');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE payroll_status AS ENUM ('draft','approved','paid');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE asset_condition AS ENUM ('Excellent','Good','Fair','Poor','Disposed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE message_channel AS ENUM ('sms','whatsapp','email','push');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE assessment_type AS ENUM ('CBC','KCSE','CAT','Exam','Project','Practical');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE vehicle_status AS ENUM ('active','maintenance','disposed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE school_plan AS ENUM ('starter','standard','professional','enterprise');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ════════════════════════════════════════════════════════════
-- SCHOOLS (Multi-tenancy root)
-- ════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS schools (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name            VARCHAR(200) NOT NULL,
  code            VARCHAR(50)  UNIQUE,
  type            VARCHAR(50)  NOT NULL DEFAULT 'Secondary School',
  curriculum      VARCHAR(50)  NOT NULL DEFAULT 'CBC',
  county          VARCHAR(100),
  subcounty       VARCHAR(100),
  address         TEXT,
  phone           VARCHAR(20),
  email           VARCHAR(150),
  website         VARCHAR(200),
  motto           VARCHAR(300),
  principal       VARCHAR(150),
  logo_url        VARCHAR(500),
  plan            school_plan  NOT NULL DEFAULT 'standard',
  plan_expiry     DATE,
  max_students    INTEGER      DEFAULT 1000,
  is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
  settings        JSONB        DEFAULT '{}',
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- ════════════════════════════════════════════════════════════
-- USERS & AUTH
-- ════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS users (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id       UUID         NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name            VARCHAR(150) NOT NULL,
  email           VARCHAR(150) NOT NULL,
  password_hash   VARCHAR(255) NOT NULL,
  role            user_role    NOT NULL DEFAULT 'teacher',
  phone           VARCHAR(20),
  avatar_url      VARCHAR(500),
  is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
  must_change_pw  BOOLEAN      NOT NULL DEFAULT FALSE,
  last_login      TIMESTAMPTZ,
  login_attempts  INTEGER      NOT NULL DEFAULT 0,
  locked_until    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  UNIQUE(email, school_id)
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id     UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  VARCHAR(64)  NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ  NOT NULL,
  ip_address  VARCHAR(45),
  user_agent  TEXT,
  revoked     BOOLEAN      NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS password_resets (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id     UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  VARCHAR(64)  NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ  NOT NULL,
  used        BOOLEAN      NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id   UUID         NOT NULL,
  user_id     UUID,
  action      VARCHAR(100) NOT NULL,
  resource    VARCHAR(100) NOT NULL,
  resource_id TEXT,
  details     JSONB,
  ip_address  VARCHAR(45),
  user_agent  TEXT,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- ════════════════════════════════════════════════════════════
-- ACADEMIC STRUCTURE
-- ════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS classes (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id   UUID         NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name        VARCHAR(50)  NOT NULL,
  stream      VARCHAR(20),
  level       VARCHAR(50),
  teacher_id  UUID         REFERENCES users(id) ON DELETE SET NULL,
  capacity    INTEGER      DEFAULT 45,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS subjects (
  id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id        UUID         NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  code             VARCHAR(10)  NOT NULL,
  name             VARCHAR(100) NOT NULL,
  level            VARCHAR(50)  DEFAULT 'All Levels',
  teacher_id       UUID         REFERENCES users(id) ON DELETE SET NULL,
  periods_per_week INTEGER      DEFAULT 4,
  is_examinable    BOOLEAN      DEFAULT TRUE,
  is_active        BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS timetables (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id   UUID         NOT NULL,
  class_id    UUID         NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  subject_id  UUID         NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  teacher_id  UUID         REFERENCES users(id) ON DELETE SET NULL,
  day_of_week SMALLINT     NOT NULL CHECK(day_of_week BETWEEN 1 AND 5),
  period_no   SMALLINT     NOT NULL,
  start_time  TIME         NOT NULL,
  end_time    TIME         NOT NULL,
  term        VARCHAR(20),
  year        SMALLINT,
  UNIQUE(class_id, day_of_week, period_no, term, year)
);

CREATE TABLE IF NOT EXISTS assignments (
  id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id    UUID         NOT NULL,
  class_id     UUID         NOT NULL REFERENCES classes(id),
  subject_id   UUID         NOT NULL REFERENCES subjects(id),
  teacher_id   UUID         NOT NULL REFERENCES users(id),
  title        VARCHAR(200) NOT NULL,
  description  TEXT,
  due_date     DATE         NOT NULL,
  max_score    INTEGER      DEFAULT 100,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS terms (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id   UUID         NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name        VARCHAR(50)  NOT NULL,
  year        SMALLINT     NOT NULL,
  term_no     SMALLINT     NOT NULL CHECK(term_no BETWEEN 1 AND 3),
  start_date  DATE         NOT NULL,
  end_date    DATE         NOT NULL,
  is_current  BOOLEAN      NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS events (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id   UUID         NOT NULL,
  title       VARCHAR(200) NOT NULL,
  description TEXT,
  event_date  DATE         NOT NULL,
  end_date    DATE,
  type        VARCHAR(50)  DEFAULT 'general',
  created_by  UUID         REFERENCES users(id),
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- ════════════════════════════════════════════════════════════
-- STUDENTS & ADMISSIONS
-- ════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS students (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id       UUID         NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  adm_no          VARCHAR(30)  NOT NULL,
  first_name      VARCHAR(80)  NOT NULL,
  last_name       VARCHAR(80)  NOT NULL,
  other_names     VARCHAR(80),
  date_of_birth   DATE,
  gender          gender_type,
  nationality     VARCHAR(50)  DEFAULT 'Kenyan',
  religion        VARCHAR(50),
  blood_group     VARCHAR(5),
  class_id        UUID         REFERENCES classes(id) ON DELETE SET NULL,
  stream          VARCHAR(20),
  admission_date  DATE         NOT NULL DEFAULT CURRENT_DATE,
  previous_school VARCHAR(200),
  medical_notes   TEXT,
  photo_url       VARCHAR(500),
  nemis_no        VARCHAR(30),
  status          student_status NOT NULL DEFAULT 'active',
  user_id         UUID         REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  UNIQUE(adm_no, school_id)
);

CREATE TABLE IF NOT EXISTS guardians (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  student_id    UUID         NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  school_id     UUID         NOT NULL,
  name          VARCHAR(150) NOT NULL,
  relationship  VARCHAR(50)  NOT NULL DEFAULT 'Parent',
  phone         VARCHAR(20)  NOT NULL,
  email         VARCHAR(150),
  id_number     VARCHAR(20),
  occupation    VARCHAR(100),
  address       TEXT,
  is_primary    BOOLEAN      NOT NULL DEFAULT TRUE,
  user_id       UUID         REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS student_history (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  student_id  UUID         NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  school_id   UUID         NOT NULL,
  event_type  VARCHAR(50)  NOT NULL,
  description TEXT,
  from_class  VARCHAR(50),
  to_class    VARCHAR(50),
  done_by     UUID         REFERENCES users(id),
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS admissions (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id       UUID         NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  ref_no          VARCHAR(30)  NOT NULL,
  first_name      VARCHAR(80)  NOT NULL,
  last_name       VARCHAR(80)  NOT NULL,
  date_of_birth   DATE,
  gender          gender_type,
  grade_applying  VARCHAR(50)  NOT NULL,
  previous_school VARCHAR(200),
  parent_name     VARCHAR(150) NOT NULL,
  parent_phone    VARCHAR(20)  NOT NULL,
  parent_email    VARCHAR(150),
  address         TEXT,
  documents       JSONB        DEFAULT '[]',
  status          admission_status NOT NULL DEFAULT 'pending',
  notes           TEXT,
  reviewed_by     UUID         REFERENCES users(id),
  reviewed_at     TIMESTAMPTZ,
  student_id      UUID         REFERENCES students(id),
  applied_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS student_documents (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  student_id  UUID         NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  school_id   UUID         NOT NULL,
  type        VARCHAR(50)  NOT NULL,
  filename    VARCHAR(255) NOT NULL,
  file_url    VARCHAR(500) NOT NULL,
  file_size   INTEGER,
  uploaded_by UUID         REFERENCES users(id),
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- ════════════════════════════════════════════════════════════
-- ATTENDANCE
-- ════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS attendance (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id   UUID             NOT NULL,
  student_id  UUID             NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  class_id    UUID             NOT NULL REFERENCES classes(id),
  date        DATE             NOT NULL,
  session     session_type     NOT NULL DEFAULT 'morning',
  status      attendance_status NOT NULL DEFAULT 'present',
  reason      TEXT,
  marked_by   UUID             REFERENCES users(id),
  created_at  TIMESTAMPTZ      NOT NULL DEFAULT NOW(),
  UNIQUE(student_id, date, session)
);

CREATE TABLE IF NOT EXISTS attendance_logs (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id   UUID         NOT NULL,
  class_id    UUID         NOT NULL,
  date        DATE         NOT NULL,
  session     session_type NOT NULL,
  total       INTEGER,
  present     INTEGER,
  absent      INTEGER,
  late        INTEGER,
  excused     INTEGER,
  marked_by   UUID         REFERENCES users(id),
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  UNIQUE(class_id, date, session)
);

-- ════════════════════════════════════════════════════════════
-- CBC / CBE ASSESSMENTS
-- ════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS learning_areas (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id   UUID         NOT NULL,
  subject_id  UUID         NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  name        VARCHAR(150) NOT NULL,
  description TEXT,
  level       VARCHAR(50)
);

CREATE TABLE IF NOT EXISTS assessments (
  id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id    UUID             NOT NULL,
  class_id     UUID             NOT NULL REFERENCES classes(id),
  subject_id   UUID             NOT NULL REFERENCES subjects(id),
  teacher_id   UUID             NOT NULL REFERENCES users(id),
  term         VARCHAR(20)      NOT NULL,
  year         SMALLINT         NOT NULL,
  type         assessment_type  NOT NULL DEFAULT 'CBC',
  title        VARCHAR(200),
  out_of       REAL             DEFAULT 4,
  created_at   TIMESTAMPTZ      NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS assessment_scores (
  id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  assessment_id  UUID         NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  student_id     UUID         NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  school_id      UUID         NOT NULL,
  score          REAL,
  rubric_level   SMALLINT     CHECK(rubric_level BETWEEN 1 AND 4),
  percentage     REAL         GENERATED ALWAYS AS (CASE WHEN score IS NOT NULL AND score <= 100 THEN score ELSE rubric_level * 25.0 END) STORED,
  grade          VARCHAR(5),
  remarks        TEXT,
  entered_by     UUID         REFERENCES users(id),
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  UNIQUE(assessment_id, student_id)
);

-- ════════════════════════════════════════════════════════════
-- FEES & FINANCE
-- ════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS fee_structures (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id   UUID         NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  item        VARCHAR(150) NOT NULL,
  level       VARCHAR(100) NOT NULL DEFAULT 'All Levels',
  term_1      NUMERIC(12,2) NOT NULL DEFAULT 0,
  term_2      NUMERIC(12,2) NOT NULL DEFAULT 0,
  term_3      NUMERIC(12,2) NOT NULL DEFAULT 0,
  annual      NUMERIC(12,2) GENERATED ALWAYS AS (term_1 + term_2 + term_3) STORED,
  is_active   BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS invoices (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id       UUID          NOT NULL,
  student_id      UUID          NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  term            VARCHAR(20)   NOT NULL,
  year            SMALLINT      NOT NULL,
  total_amount    NUMERIC(12,2) NOT NULL,
  amount_paid     NUMERIC(12,2) NOT NULL DEFAULT 0,
  balance         NUMERIC(12,2) GENERATED ALWAYS AS (total_amount - amount_paid) STORED,
  status          invoice_status NOT NULL DEFAULT 'unpaid',
  due_date        DATE,
  notes           TEXT,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  UNIQUE(student_id, term, year)
);

CREATE TABLE IF NOT EXISTS payments (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id     UUID           NOT NULL,
  student_id    UUID           NOT NULL REFERENCES students(id),
  invoice_id    UUID           REFERENCES invoices(id),
  amount        NUMERIC(12,2)  NOT NULL,
  method        payment_method NOT NULL,
  reference     VARCHAR(100),
  mpesa_receipt VARCHAR(20),
  phone_number  VARCHAR(20),
  status        payment_status NOT NULL DEFAULT 'confirmed',
  payment_date  DATE           NOT NULL DEFAULT CURRENT_DATE,
  received_by   UUID           REFERENCES users(id),
  notes         TEXT,
  receipt_no    VARCHAR(30)    UNIQUE,
  created_at    TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS mpesa_transactions (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id             UUID         NOT NULL,
  checkout_request_id   VARCHAR(100) UNIQUE,
  merchant_request_id   VARCHAR(100),
  amount                NUMERIC(12,2),
  phone_number          VARCHAR(20),
  reference             VARCHAR(100),
  result_code           INTEGER,
  result_desc           TEXT,
  mpesa_receipt_no      VARCHAR(20),
  transaction_date      VARCHAR(20),
  student_id            UUID         REFERENCES students(id),
  status                VARCHAR(20)  DEFAULT 'pending',
  created_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- ════════════════════════════════════════════════════════════
-- HR & PAYROLL
-- ════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS employees (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id           UUID          NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  staff_id            VARCHAR(30)   NOT NULL,
  user_id             UUID          REFERENCES users(id) ON DELETE SET NULL,
  first_name          VARCHAR(80)   NOT NULL,
  last_name           VARCHAR(80)   NOT NULL,
  role                VARCHAR(80)   NOT NULL,
  department          VARCHAR(80),
  phone               VARCHAR(20),
  email               VARCHAR(150),
  id_number           VARCHAR(20),
  kra_pin             VARCHAR(20),
  nssf_no             VARCHAR(20),
  nhif_no             VARCHAR(20),
  basic_salary        NUMERIC(12,2) NOT NULL DEFAULT 0,
  house_allowance     NUMERIC(12,2) DEFAULT 0,
  transport_allowance NUMERIC(12,2) DEFAULT 0,
  join_date           DATE,
  contract_type       VARCHAR(30)   DEFAULT 'permanent',
  status              VARCHAR(20)   NOT NULL DEFAULT 'active',
  bank_name           VARCHAR(100),
  bank_account        VARCHAR(30),
  created_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  UNIQUE(staff_id, school_id)
);

CREATE TABLE IF NOT EXISTS leave_requests (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id     UUID          NOT NULL,
  employee_id   UUID          NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  leave_type    VARCHAR(50)   NOT NULL,
  from_date     DATE          NOT NULL,
  to_date       DATE          NOT NULL,
  days          INTEGER       NOT NULL,
  reason        TEXT,
  status        leave_status  NOT NULL DEFAULT 'pending',
  approved_by   UUID          REFERENCES users(id),
  approved_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payroll (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id           UUID           NOT NULL,
  employee_id         UUID           NOT NULL REFERENCES employees(id),
  month               SMALLINT       NOT NULL,
  year                SMALLINT       NOT NULL,
  basic_salary        NUMERIC(12,2)  NOT NULL,
  house_allowance     NUMERIC(12,2)  DEFAULT 0,
  transport           NUMERIC(12,2)  DEFAULT 0,
  other_allowances    NUMERIC(12,2)  DEFAULT 0,
  gross_pay           NUMERIC(12,2)  NOT NULL,
  nhif_deduction      NUMERIC(12,2)  DEFAULT 0,
  nssf_deduction      NUMERIC(12,2)  DEFAULT 0,
  paye_deduction      NUMERIC(12,2)  DEFAULT 0,
  other_deductions    NUMERIC(12,2)  DEFAULT 0,
  net_pay             NUMERIC(12,2)  NOT NULL,
  status              payroll_status NOT NULL DEFAULT 'draft',
  paid_at             TIMESTAMPTZ,
  created_at          TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
  UNIQUE(employee_id, month, year)
);

-- ════════════════════════════════════════════════════════════
-- COMMUNICATION
-- ════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS messages (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id       UUID           NOT NULL,
  sent_by         UUID           REFERENCES users(id),
  channel         message_channel NOT NULL,
  recipient_group VARCHAR(100),
  subject         VARCHAR(300),
  body            TEXT           NOT NULL,
  total_count     INTEGER        DEFAULT 0,
  sent_count      INTEGER        DEFAULT 0,
  failed_count    INTEGER        DEFAULT 0,
  cost_kes        NUMERIC(10,2)  DEFAULT 0,
  status          VARCHAR(20)    DEFAULT 'sent',
  scheduled_at    TIMESTAMPTZ,
  sent_at         TIMESTAMPTZ    DEFAULT NOW(),
  created_at      TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS message_logs (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  message_id  UUID         NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  recipient   VARCHAR(150) NOT NULL,
  status      VARCHAR(20)  DEFAULT 'pending',
  error_msg   TEXT,
  sent_at     TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS notifications (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id   UUID         NOT NULL,
  user_id     UUID         REFERENCES users(id) ON DELETE CASCADE,
  type        VARCHAR(50)  NOT NULL,
  title       VARCHAR(200) NOT NULL,
  message     TEXT         NOT NULL,
  is_read     BOOLEAN      NOT NULL DEFAULT FALSE,
  action_url  VARCHAR(300),
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- ════════════════════════════════════════════════════════════
-- INVENTORY
-- ════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS assets (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id       UUID           NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  asset_id        VARCHAR(30)    NOT NULL,
  name            VARCHAR(200)   NOT NULL,
  category        VARCHAR(80)    NOT NULL,
  quantity        INTEGER        NOT NULL DEFAULT 1,
  condition       asset_condition DEFAULT 'Good',
  location        VARCHAR(150),
  unit_value      NUMERIC(12,2)  DEFAULT 0,
  total_value     NUMERIC(14,2)  GENERATED ALWAYS AS (quantity * unit_value) STORED,
  serial_no       VARCHAR(100),
  purchase_date   DATE,
  warranty_expiry DATE,
  notes           TEXT,
  created_at      TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS inventory_stock (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id     UUID          NOT NULL,
  name          VARCHAR(200)  NOT NULL,
  category      VARCHAR(80)   NOT NULL,
  quantity      NUMERIC(12,2) NOT NULL DEFAULT 0,
  min_level     NUMERIC(12,2) NOT NULL DEFAULT 10,
  unit          VARCHAR(30)   NOT NULL DEFAULT 'pieces',
  unit_cost     NUMERIC(10,2) DEFAULT 0,
  supplier      VARCHAR(150),
  last_updated  TIMESTAMPTZ   DEFAULT NOW(),
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id   UUID          NOT NULL,
  stock_id    UUID          NOT NULL REFERENCES inventory_stock(id) ON DELETE CASCADE,
  type        VARCHAR(20)   NOT NULL CHECK(type IN ('in','out','adjustment')),
  quantity    NUMERIC(12,2) NOT NULL,
  reason      TEXT,
  reference   VARCHAR(100),
  moved_by    UUID          REFERENCES users(id),
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id     UUID           NOT NULL,
  po_no         VARCHAR(30)    NOT NULL UNIQUE,
  item          VARCHAR(300)   NOT NULL,
  supplier      VARCHAR(150),
  quantity      NUMERIC(12,2)  NOT NULL,
  unit_price    NUMERIC(12,2)  DEFAULT 0,
  total_amount  NUMERIC(14,2)  NOT NULL,
  notes         TEXT,
  status        VARCHAR(20)    DEFAULT 'pending' CHECK(status IN ('pending','approved','ordered','received','cancelled')),
  approved_by   UUID           REFERENCES users(id),
  created_by    UUID           REFERENCES users(id),
  created_at    TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

-- ════════════════════════════════════════════════════════════
-- TRANSPORT
-- ════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS vehicles (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id         UUID           NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  reg_no            VARCHAR(20)    NOT NULL,
  make_model        VARCHAR(100),
  type              VARCHAR(50)    DEFAULT 'School Bus',
  capacity          INTEGER        DEFAULT 30,
  fuel_type         VARCHAR(20)    DEFAULT 'Diesel',
  mileage           INTEGER        DEFAULT 0,
  status            vehicle_status NOT NULL DEFAULT 'active',
  next_service      DATE,
  insurance_expiry  DATE,
  inspection_expiry DATE,
  driver_id         UUID,
  created_at        TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
  UNIQUE(reg_no, school_id)
);

CREATE TABLE IF NOT EXISTS drivers (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id       UUID         NOT NULL,
  name            VARCHAR(150) NOT NULL,
  phone           VARCHAR(20)  NOT NULL,
  license_no      VARCHAR(30),
  license_expiry  DATE,
  psv_badge       VARCHAR(30),
  id_number       VARCHAR(20),
  vehicle_id      UUID         REFERENCES vehicles(id) ON DELETE SET NULL,
  status          VARCHAR(20)  DEFAULT 'active',
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

ALTER TABLE vehicles DROP CONSTRAINT IF EXISTS vehicles_driver_id_fkey;
ALTER TABLE vehicles ADD CONSTRAINT vehicles_driver_id_fkey
  FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS routes (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id       UUID          NOT NULL,
  name            VARCHAR(150)  NOT NULL,
  stops           TEXT,
  distance_km     NUMERIC(8,2),
  vehicle_id      UUID          REFERENCES vehicles(id) ON DELETE SET NULL,
  driver_id       UUID          REFERENCES drivers(id) ON DELETE SET NULL,
  fee_per_term    NUMERIC(10,2) DEFAULT 0,
  students_count  INTEGER       DEFAULT 0,
  status          VARCHAR(20)   DEFAULT 'active',
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

-- ════════════════════════════════════════════════════════════
-- INDEXES (Performance)
-- ════════════════════════════════════════════════════════════
CREATE INDEX IF NOT EXISTS idx_users_email        ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_school       ON users(school_id);
CREATE INDEX IF NOT EXISTS idx_students_school    ON students(school_id);
CREATE INDEX IF NOT EXISTS idx_students_class     ON students(class_id);
CREATE INDEX IF NOT EXISTS idx_students_adm       ON students(adm_no);
CREATE INDEX IF NOT EXISTS idx_students_status    ON students(status, school_id);
CREATE INDEX IF NOT EXISTS idx_students_name      ON students USING gin(to_tsvector('english', first_name || ' ' || last_name));
CREATE INDEX IF NOT EXISTS idx_att_date           ON attendance(date, school_id);
CREATE INDEX IF NOT EXISTS idx_att_student        ON attendance(student_id, date);
CREATE INDEX IF NOT EXISTS idx_att_class          ON attendance(class_id, date);
CREATE INDEX IF NOT EXISTS idx_payments_student   ON payments(student_id);
CREATE INDEX IF NOT EXISTS idx_payments_date      ON payments(payment_date, school_id);
CREATE INDEX IF NOT EXISTS idx_invoices_student   ON invoices(student_id);
CREATE INDEX IF NOT EXISTS idx_invoices_status    ON invoices(status, school_id);
CREATE INDEX IF NOT EXISTS idx_audit_school       ON audit_logs(school_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_school    ON messages(school_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notif_user         ON notifications(user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_scores_student     ON assessment_scores(student_id);
CREATE INDEX IF NOT EXISTS idx_scores_assessment  ON assessment_scores(assessment_id);
CREATE INDEX IF NOT EXISTS idx_refresh_user       ON refresh_tokens(user_id, revoked);
CREATE INDEX IF NOT EXISTS idx_employees_school   ON employees(school_id);
CREATE INDEX IF NOT EXISTS idx_payroll_emp        ON payroll(employee_id, year, month);

-- ════════════════════════════════════════════════════════════
-- TRIGGERS — auto-update updated_at
-- ════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

DO $$ DECLARE t TEXT;
BEGIN FOR t IN SELECT unnest(ARRAY['schools','users','students','invoices','assets','assessment_scores'])
LOOP EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_updated ON %s; CREATE TRIGGER trg_%s_updated BEFORE UPDATE ON %s FOR EACH ROW EXECUTE FUNCTION update_updated_at()', t,t,t,t);
END LOOP; END $$;

-- ════════════════════════════════════════════════════════════
-- TRIGGER — auto-update invoice status
-- ════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION update_invoice_status()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.amount_paid >= NEW.total_amount THEN NEW.status = 'paid';
  ELSIF NEW.amount_paid > 0 THEN NEW.status = 'partial';
  ELSE NEW.status = 'unpaid';
  END IF;
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_invoice_status ON invoices;
CREATE TRIGGER trg_invoice_status
  BEFORE INSERT OR UPDATE OF amount_paid ON invoices
  FOR EACH ROW EXECUTE FUNCTION update_invoice_status();
