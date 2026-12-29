# Trippnity Backend

Phase 1 — Backend Foundation for the Trippnity platform.

A modular, secure, production-oriented **Express + TypeScript** API that will
back the existing Trippnity React frontend. This phase establishes the
foundation only: configuration, security middleware, request validation,
structured logging, centralized error handling, and a health endpoint.

## Why frontend and backend are separate repositories

The frontend (`trippinity-frontend`) and backend (`trippinity-backend`) are two
independent Git repositories with a clear separation of concerns:

- **Frontend** owns the UI: React pages/components, login and signup screens,
  Google OAuth initiation, Supabase browser session management, the auth
  context, routing, forms and client-side validation, and rendering API
  responses.
- **Backend** owns server-side concerns: access-token verification,
  role-based authorization, profile/trip/wishlist/booking/payment/planner/admin
  logic, server-side validation, and security.

They communicate exclusively over **HTTP APIs**. The frontend calls the backend
at `http://localhost:5000` (configurable), and the backend restricts cross-origin
access to the approved frontend origins.

Keeping them separate lets each be deployed, versioned, and scaled
independently, and keeps secrets (service-role keys, payment secrets) strictly
server-side.

## Tech stack

- Node.js (`^20.19.0 || ^22.12.0 || >=24.0.0`)
- Express 4
- TypeScript
- Zod (environment + request validation)
- Helmet (HTTP security headers)
- CORS (origin restrictions)
- Pino + pino-http (structured logging)
- Vitest + Supertest (tests)

## Required software

- Node.js `^20.19.0 || ^22.12.0 || >=24.0.0` and npm 10+ (developed against Node 26 / npm 12)
- Git

## Installation

```bash
cd trippinity-backend
npm install
cp .env.example .env   # then adjust values if needed
```

## Environment configuration

All configuration is validated at startup with Zod (see `src/config/env.ts`).
The process fails fast with a readable error if validation fails.

| Variable        | Required | Default                                                                    | Description                                          |
| --------------- | -------- | -------------------------------------------------------------------------- | ---------------------------------------------------- |
| `NODE_ENV`      | no       | `development`                                                              | `development` \| `test` \| `production`              |
| `PORT`          | no       | `5000`                                                                     | Port the HTTP server listens on                      |
| `FRONTEND_URL`  | no       | `http://localhost:8080`                                                    | Primary allowed frontend origin                      |
| `FRONTEND_URLS` | no       | `http://localhost:8080,http://localhost:5173,https://trippinity.vercel.app` | Comma-separated list of additional allowed origins   |
| `LOG_LEVEL`     | no       | `info`                                                                     | `fatal` \| `error` \| `warn` \| `info` \| `debug` \| `trace` \| `silent` |

Allowed CORS origins are the de-duplicated union of `FRONTEND_URL` and
`FRONTEND_URLS`. No database credentials, Supabase service-role keys, or payment
secrets are used in this phase. The real `.env` file is git-ignored.

## Scripts

```bash
npm run dev          # start dev server with hot reload (tsx watch)
npm run build        # compile TypeScript to dist/
npm start            # run the compiled server (node dist/server.js)
npm test             # run tests once (Vitest)
npm run test:watch   # run tests in watch mode
npm run typecheck    # type-check without emitting
```

## Running the development server

```bash
npm run dev
```

The API listens on `http://localhost:5000` by default.

## Running tests

```bash
npm test
```

Tests use Vitest + Supertest and run entirely in-process. They do **not** connect
to Supabase or any external database.

## Build and run production output

```bash
npm run build
npm start
```

## Health endpoint

```
GET http://localhost:5000/api/health
```

Example response (HTTP 200):

```json
{
  "success": true,
  "message": "Trippnity API is running",
  "data": {
    "status": "healthy",
    "uptime": 123.45,
    "timestamp": "2026-11-28T00:00:00.000Z",
    "environment": "development"
  }
}
```

This endpoint reports server availability only. It intentionally does **not**
claim database health, because database integration is not part of Phase 1.

## Local development URLs

- Frontend: http://localhost:8080
- Backend: http://localhost:5000
- Health: http://localhost:5000/api/health

## Current implementation scope (Phase 1)

- Centralized, validated environment configuration (Zod)
- Modular Express app (`app.ts`) separated from the server bootstrap (`server.ts`)
- Security middleware: Helmet + restricted CORS (explicit allow-list, no wildcard)
- Structured request logging with request IDs and sensitive-field redaction
- Reusable Zod request-validation middleware (body / query / params)
- Centralized error handling with a consistent error format
- `GET /api/health` endpoint
- Automated tests (health, CORS, middleware/error handling)

## Deferred to later phases

The following are intentionally **not** implemented in Phase 1 and must not be
assumed to exist:

- Supabase authentication and JWT/access-token verification
- Role-based authorization
- User/profile APIs
- Database connections, migrations, and RLS policies
- Trip, wishlist, booking, and payment APIs
- Planner onboarding and admin functionality
- Email notifications
- AI chat and MCP integrations
- Frontend API integration or UI changes
