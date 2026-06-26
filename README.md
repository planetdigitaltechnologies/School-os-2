# 🏫 School OS Kenya — Production Backend

**Node.js + Express + PostgreSQL — Full-Stack School Management SaaS**

---

## 📋 System Architecture

```
┌─────────────────────────────────────────────────────────┐
│                   SCHOOL OS KENYA                        │
├──────────────┬──────────────────┬───────────────────────┤
│  PWA Frontend│   Express API    │   PostgreSQL DB        │
│  (HTML/JS)   │   Node.js v18+   │   AWS RDS / Supabase  │
│  Served from │   JWT Auth       │   Full Schema          │
│  /public     │   RBAC Roles     │   Auto-migrates        │
│              │   Rate Limiting  │   on first boot        │
└──────────────┴──────────────────┴───────────────────────┘
```

## 🔐 Security Features

| Feature | Implementation |
|---|---|
| Passwords | `bcrypt` with cost factor 12 (configurable) |
| Authentication | JWT access tokens (15 min) + refresh tokens (7 days) |
| Token storage | Refresh token hashes stored in DB, never plain text |
| Account lockout | 5 failed attempts → 15 min lockout |
| RBAC | Role checked server-side on every API route |
| Multi-tenancy | Every query scoped to `school_id` — no cross-school leakage |
| Audit trail | Every write action logged with user, IP, timestamp |
| Rate limiting | 200 req/15min global, 10 req/15min for login |
| SQL injection | Parameterised queries everywhere (no string interpolation) |
| XSS/CSRF | Helmet.js security headers + strict CSP |
| HTTPS | Enforced via proxy (Nginx/Caddy in production) |
| Secrets | All via `.env` — never hardcoded |

---

## 🚀 Quick Start (Local Development)

### 1. Prerequisites
```bash
node --version   # >= 18.0.0
psql --version   # PostgreSQL >= 14
```

### 2. Create PostgreSQL database
```sql
-- Connect as postgres superuser
CREATE USER schoolos_user WITH PASSWORD 'your_strong_password';
CREATE DATABASE schoolos_kenya OWNER schoolos_user;
GRANT ALL PRIVILEGES ON DATABASE schoolos_kenya TO schoolos_user;
-- Connect to the new database and enable extensions
\c schoolos_kenya
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";
```

### 3. Configure environment
```bash
cp .env.example .env
# Edit .env with your database credentials and secrets
nano .env
```

Generate secure JWT secrets:
```bash
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
```

### 4. Install dependencies
```bash
npm install
```

### 5. Run migration (creates all tables + demo data)
```bash
npm run migrate
# Or let the server auto-migrate on first boot:
npm start
```

### 6. Start the server
```bash
npm run dev    # Development (auto-reload)
npm start      # Production
```

Server starts at: **http://localhost:3000**
Health check: **http://localhost:3000/api/health**

---

## 👤 Demo Accounts

| Role | Email | Password |
|---|---|---|
| Admin | admin@greenvalley.ac.ke | admin123 |
| Teacher | teacher@greenvalley.ac.ke | teacher123 |
| Principal | principal@greenvalley.ac.ke | principal123 |
| Accountant | accounts@greenvalley.ac.ke | accounts123 |
| Parent | parent@gmail.com | parent123 |

---

## 📁 Project Structure

```
school-os-production/
├── src/
│   ├── server.js              # Main Express app + startup
│   ├── db/
│   │   ├── pool.js            # PostgreSQL connection pool (SSL, WAL)
│   │   └── migrate.js         # Auto-migration on first boot
│   ├── middleware/
│   │   └── auth.js            # JWT verify + RBAC + rate limiter
│   ├── routes/
│   │   ├── auth.js            # Login, logout, refresh, change-password
│   │   ├── students.js        # Student CRUD, search, history
│   │   ├── fees.js            # Invoices, payments, M-Pesa STK push
│   │   ├── attendance.js      # Bulk mark, reports, monthly summary
│   │   ├── assessments.js     # CBC scores, leaderboard, class report
│   │   ├── hr.js              # Employees, leave, payroll (KRA 2024)
│   │   ├── communication.js   # SMS, WhatsApp, email, notifications
│   │   ├── academic.js        # Classes, subjects, timetables, inventory,
│   │   │                      # transport, analytics, settings
│   │   └── ai.js              # Exam generator, lesson plan, report comment
│   └── utils/
│       ├── logger.js          # File + console logger
│       ├── jwt.js             # Sign/verify JWT (no external dep)
│       └── helpers.js         # Response helpers, audit log, validators
├── scripts/
│   ├── schema.sql             # Complete PostgreSQL schema (31 tables)
│   └── migrate.js             # Full seed script (run standalone)
├── public/                    # Frontend PWA (copy school-os-kenya.html here)
│   └── index.html             # ← rename school-os-kenya.html to this
├── uploads/                   # File uploads
├── logs/                      # App logs
├── .env.example               # Environment template
├── package.json
└── README.md
```

---

## 🌐 API Reference

### Authentication
| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/auth/login` | Login → returns access + refresh tokens |
| POST | `/api/auth/refresh` | Get new access token |
| POST | `/api/auth/logout` | Revoke refresh token |
| GET  | `/api/auth/me` | Current user info |
| POST | `/api/auth/change-password` | Change password |

### Students
| Method | Endpoint | Description |
|---|---|---|
| GET  | `/api/students` | List (search, filter, paginate) |
| POST | `/api/students` | Admit new student |
| GET  | `/api/students/:id` | Full student profile |
| PUT  | `/api/students/:id` | Update student |
| DELETE | `/api/students/:id` | Deactivate student |
| GET  | `/api/students/:id/attendance` | Attendance history |
| GET  | `/api/students/:id/scores` | CBC assessment scores |
| GET  | `/api/students/stats/summary` | Dashboard stats |

### Fees
| Method | Endpoint | Description |
|---|---|---|
| GET  | `/api/fees/structures` | Fee structure list |
| POST | `/api/fees/structures` | Add fee item |
| GET  | `/api/fees/invoices` | List invoices (filter by status/class) |
| GET  | `/api/fees/summary` | Collection stats |
| POST | `/api/fees/payments` | Record payment + auto-update invoice |
| GET  | `/api/fees/payments/:studentId` | Payment history |
| POST | `/api/fees/mpesa/stk` | Send M-Pesa STK push |
| POST | `/api/fees/mpesa/callback` | Daraja callback (auto-confirm) |

### Attendance
| Method | Endpoint | Description |
|---|---|---|
| GET  | `/api/attendance` | Get class attendance for a date |
| POST | `/api/attendance/bulk` | Mark entire class at once |
| GET  | `/api/attendance/summary` | Today's school-wide summary |
| GET  | `/api/attendance/monthly` | Monthly by class |

### CBC Assessments
| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/assessments` | Create assessment session |
| POST | `/api/assessments/:id/scores` | Save bulk scores |
| GET  | `/api/assessments/:id/scores` | Get scores |
| GET  | `/api/assessments/class/:classId` | Class report card data |
| GET  | `/api/assessments/top-students` | Leaderboard |

### HR & Payroll
| Method | Endpoint | Description |
|---|---|---|
| GET  | `/api/hr/employees` | Staff list |
| POST | `/api/hr/employees` | Add employee |
| PUT  | `/api/hr/employees/:id` | Update employee |
| GET  | `/api/hr/employees/stats` | HR dashboard stats |
| GET  | `/api/hr/leave` | Leave requests |
| POST | `/api/hr/leave` | Submit leave request |
| PATCH | `/api/hr/leave/:id/approve` | Approve/reject leave |
| GET  | `/api/hr/payroll` | Compute payroll (KRA 2024 bands) |
| POST | `/api/hr/payroll/generate` | Persist payroll for month |

### Communication
| Method | Endpoint | Description |
|---|---|---|
| GET  | `/api/communications` | Message history |
| POST | `/api/communications/send` | Send SMS/WhatsApp/Email |
| GET  | `/api/communications/templates` | Message templates |
| GET  | `/api/communications/notifications` | User notifications |
| PATCH | `/api/communications/notifications/:id/read` | Mark read |

### Academics
| Method | Endpoint | Description |
|---|---|---|
| GET/POST | `/api/classes` | Classes management |
| GET/POST | `/api/subjects` | Subjects management |
| GET/POST | `/api/timetable/:classId` | Timetable |
| GET/PATCH | `/api/terms` | Academic terms |

### Analytics
| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/analytics/dashboard` | All KPIs in one call |
| GET | `/api/analytics/fees-trend` | Monthly fee collection |
| GET | `/api/analytics/attendance-by-class` | Attendance breakdown |

### AI Assistant
| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/ai/exam` | Generate exam paper |
| POST | `/api/ai/lesson-plan` | Generate lesson plan |
| POST | `/api/ai/report-comment` | Generate CBC report comment |
| POST | `/api/ai/marking-scheme` | Generate marking scheme |

---

## 🏭 Production Deployment

### Option A — AWS EC2 + RDS PostgreSQL

```bash
# 1. Launch EC2 (Ubuntu 22.04, t3.small minimum)
# 2. Create RDS PostgreSQL 15 instance (db.t3.micro minimum)
# 3. Configure security groups (EC2 can reach RDS on port 5432)

# On the EC2 instance:
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash -
sudo apt-get install -y nodejs

# Upload code, then:
npm install --production
cp .env.example .env
# Edit .env with RDS endpoint, credentials, SSL=true

# Run with PM2
npm install -g pm2
pm2 start src/server.js --name school-os
pm2 startup && pm2 save

# Nginx reverse proxy
sudo apt install nginx
# Configure /etc/nginx/sites-available/school-os (see below)
```

### Nginx config (`/etc/nginx/sites-available/school-os`)
```nginx
server {
    listen 80;
    server_name yourdomain.com;
    return 301 https://$host$request_uri;
}
server {
    listen 443 ssl;
    server_name yourdomain.com;
    ssl_certificate     /etc/letsencrypt/live/yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/yourdomain.com/privkey.pem;
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
    }
}
```

### Option B — Supabase (Managed PostgreSQL, free tier)
1. Create project at supabase.com
2. Copy connection string from Settings → Database
3. Set `DB_HOST`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_SSL=true`
4. Deploy server anywhere (Railway, Render, Fly.io)

### Option C — Railway (One-click)
```bash
# Install Railway CLI
npm install -g @railway/cli
railway login
railway init
railway add postgresql
railway up
# Set environment variables in Railway dashboard
```

---

## 🔧 Connecting the Frontend

Copy the PWA HTML file to `/public/index.html`:
```bash
cp school-os-kenya.html public/index.html
```

Then update the frontend JS to call your API instead of localStorage.
The API base URL is `http://localhost:3000/api` (dev) or `https://yourdomain.com/api` (prod).

---

## 📊 Database Schema Summary

| Table | Purpose |
|---|---|
| schools | Multi-tenant root — one per school |
| users | All system users (admin, teacher, parent, etc.) |
| refresh_tokens | JWT refresh token store (hashed) |
| audit_logs | Tamper-proof activity log |
| classes | Class/stream registry |
| subjects | Subject registry |
| timetables | Per-class weekly timetable |
| students | Full student records |
| guardians | Parent/guardian contacts |
| admissions | Application pipeline |
| attendance | Daily per-student attendance |
| assessments | CBC/KCSE assessment sessions |
| assessment_scores | Per-student rubric scores |
| fee_structures | Fee schedule per level |
| invoices | Per-student term invoices (auto-status trigger) |
| payments | Payment records (M-Pesa, cash, bank) |
| mpesa_transactions | Daraja STK push tracking |
| employees | HR staff records |
| leave_requests | Leave management |
| payroll | Monthly payroll (KRA 2024 bands) |
| messages | Bulk communication log |
| notifications | In-app notifications |
| assets | School asset register |
| inventory_stock | Consumables stock |
| stock_movements | Stock in/out audit |
| purchase_orders | Procurement workflow |
| vehicles | Fleet register |
| drivers | Driver records |
| routes | Transport routes |
| terms | Academic term calendar |
| events | School calendar |

**31 tables | 15+ indexes | 8 PostgreSQL enums | 2 auto-triggers**

---

## 🇰🇪 Kenya-Specific Compliance

- **CBC/CBE** — 4-level rubric (EE/ME/AE/BE) assessment model
- **KNEC** — KCSE examination format support
- **KRA Payroll** — 2024 PAYE bands, NHIF, NSSF (Tier I & II)
- **M-Pesa Daraja** — STK push + callback auto-reconciliation
- **NEMIS** — Student national ID field
- **Africa's Talking** — SMS/bulk messaging integration
- **Counties** — Kenyan county/sub-county address fields
