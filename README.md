# HalalifyAPI

Backend REST API powering **HalalifyAI** — a values-led US stock research platform combining Shariah compliance screening, 20-day AI return & risk forecasts, market data pipelines, personal watchlists, and secure user profile management.

---

## Key Features

- **Authentication & Account Security**
  - Email/password signup with 6-digit OTP email verification, JWT access & multi-device refresh tokens, Google Sign-In (Firebase Admin SDK), and OTP password reset.
  - Display name editing (`PATCH /api/v1/users/me`) and onboarding investment preferences (`risk_preference`, `investment_goal`, `screening_strictness`).
- **Shariah Compliance Screening Engine**
  - Single-source-of-truth business activity & debt-to-assets screening (`Standard` ≤ 33% and `Strict` ≤ 25% limits).
  - Structured check breakdowns (`checks[]`) with exact values, limits, and derived verdicts (`compliant`, `non_compliant`, `insufficient_data`, `not_screened`).
- **AI Market Forecasts (`market-prediction-v1`)**
  - Assembles verified 61-session SIP OHLCV panels + SPY benchmark returns across 50 US equities and integrates with the internal HalalifyAI model service for 20-trading-day return & risk rankings.
- **Market Data & Fundamentals Pipelines**
  - Alpaca Markets verified SIP historical bars + Finnhub fundamentals (`P/E`, market cap, debt-to-assets).
  - Automated server-side cron scheduler (`node-cron`, US Eastern Time, Mon–Fri) with overlap protection and admin status reporting (`GET /api/v1/admin/cron/status`).
- **Watchlist API**
  - Persistent per-user stock watchlists (`GET / POST / DELETE /api/v1/watchlist`).
- **Profile Photo Upload (Private S3 + CloudFront CDN)**
  - Direct-to-S3 5-minute presigned POST (`image/*`, max 5 MB, per-user rate-limited).
  - Server-side validation, EXIF/location metadata stripping, and parallel `512×512` & `128×128` WebP generation via `sharp` under cache-busted filenames with 1-year `immutable` headers.
  - Automatic cleanup of temporary uploads, replaced photos, and photos on account deletion.
- **Interactive API Docs**
  - OpenAPI 3 / Swagger UI available at `/api-docs`.

---

## Tech Stack

- **Runtime & Framework:** Node.js (ESM), Express 5
- **Database & ORM:** MySQL 8, Sequelize 6 (migrations & seeders)
- **Validation & Security:** Zod 4, JWT, bcrypt, Firebase Admin SDK, per-user rate limiting
- **Data & Cloud Integrations:** Alpaca Markets, Finnhub, AWS S3 (`@aws-sdk/client-s3`, `@aws-sdk/s3-presigned-post`), `sharp`, `node-cron`, Nodemailer
- **Testing:** Node built-in test runner (`node --test`)

---

## Project Structure

```text
src/
├── config/          # Env validation (Zod), MySQL, Firebase, Swagger, compliance rules
├── controllers/     # Auth, Stocks, Compliance, Predictions, Watchlist, Avatar/User, Admin
├── jobs/            # Server-side cron scheduler (market data + Finnhub + compliance)
├── middlewares/     # JWT auth, admin guard, Zod validator, error handler, rate limiter
├── migrations/      # Sequelize schema migrations
├── models/          # User, UserToken, Stock, MarketData, SpyBar, Feature, ComplianceCheck, Watchlist
├── routes/          # Express v1 routers (/api/v1/*)
├── seeders/         # Initial stock universe seeders
├── services/        # Business logic (auth, compliance, AI prediction, market data, Finnhub, S3 avatar)
└── server.js        # App entry point, DB bootstrap & graceful cron shutdown
tests/               # Unit tests (AI predictions, compliance boundaries, watchlist, cron, S3 avatar)
```

---

## Getting Started

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Variables

Create a `.env` file in the project root (never commit `.env`):

```env
PORT=5000
NODE_ENV=development

# MySQL
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=root
DB_PASSWORD=your_password
DB_NAME=halalfy_db

# JWT
ACCESS_TOKEN_SECRET=your_access_secret
ACCESS_TOKEN_EXPIRY=15m
REFRESH_TOKEN_SECRET=your_refresh_secret
REFRESH_TOKEN_EXPIRY=7d

# Firebase Admin (Google Sign-In)
FIREBASE_PROJECT_ID=your_project_id
FIREBASE_CLIENT_EMAIL=your_client_email
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"

# Market Data & AI Service
ALPACA_API_KEY_ID=your_alpaca_key
ALPACA_API_SECRET_KEY=your_alpaca_secret
FINNHUB_API_KEY=your_finnhub_key
AI_SERVICE_URL=http://127.0.0.1:8000
AI_INTERNAL_SERVICE_TOKEN=your_internal_token

# Email (SMTP)
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=your_email
SMTP_PASS=your_app_password
SMTP_FROM="HalalifyAI Support <no-reply@halalify.ai>"

# AWS S3 + CloudFront CDN (Private Profile Photos)
AWS_REGION=ap-south-1
AWS_S3_BUCKET=your-private-bucket
CDN_BASE_URL=https://your-cdn-domain.cloudfront.net
# Optional if running on EC2 with an attached IAM Role:
# AWS_ACCESS_KEY_ID=
# AWS_SECRET_ACCESS_KEY=
```

### 3. Run Database Migrations & Start

```bash
npm run migrate
npm run dev
```

### 4. Run Tests

```bash
npm test
```

---

## Core API Endpoints (`/api/v1`)

| Area | Endpoints |
| :--- | :--- |
| **Health & Docs** | `GET /api/v1/health`, `GET /api-docs` |
| **Auth** | `POST /auth/register`, `POST /auth/verify-email`, `POST /auth/login`, `POST /auth/google`, `POST /auth/refresh-token`, `POST /auth/logout`, `POST /auth/forgot-password`, `POST /auth/reset-password`, `POST /auth/onboarding`, `GET /auth/me` |
| **User & Avatar** | `PATCH /users/me`, `POST /users/me/avatar/presign`, `POST /users/me/avatar/confirm`, `DELETE /users/me/avatar` |
| **Stocks** | `GET /stocks`, `GET /stocks/:id`, `GET /stocks/:id/history` |
| **Compliance** | `GET /compliance/:stockId`, `POST /admin/compliance/run` |
| **AI Forecasts** | `GET /predictions/latest` |
| **Watchlist** | `GET /watchlist`, `POST /watchlist`, `DELETE /watchlist/:stockId` |
| **Admin & Cron** | `GET /admin/cron/status` |
