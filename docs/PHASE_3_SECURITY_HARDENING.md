# Phase 3 backend security hardening

## Implemented controls

- `requestLogger` creates a UUID with `crypto.randomUUID()` for every request,
  does not accept client request IDs, and returns the same ID in
  `X-Request-Id`. Request log URLs omit query strings.
- A general API limit is 300 requests per 15 minutes per socket-derived client
  IP. `/api/health` and preflight requests are excluded. `/api/v1/me` has a
  second limit of 60 requests per 15 minutes keyed after JWT verification by
  the verified user ID.
- Rate limit responses use HTTP 429 and the normal API error body, with
  standard `RateLimit-*` and `Retry-After` headers. The default store is the
  in-memory `express-rate-limit` store.
- Express proxy trust remains disabled. `X-Forwarded-For` does not determine
  rate-limit identity.
- JSON bodies remain limited to 1 MB. URL-encoded bodies have explicit 100 KB
  and 100-parameter limits. Malformed and oversized JSON bodies receive safe
  400 and 413 API errors.
- Production frontend origins must be explicitly configured exact HTTPS
  origins. CORS allows only GET, HEAD, and OPTIONS, does not enable credentials,
  and continues to permit requests without `Origin`.
- Existing Helmet defaults remain active. HSTS is explicitly enabled only in
  production. No CSP was added because the API does not serve the frontend.
- Server request/header/keep-alive timeouts are bounded. Shutdown is
  idempotent, drains connections, and force-closes them after ten seconds.
- Error and request logging avoid request bodies and sensitive values. Internal
  5xx client responses remain generic.

## Input validation and route scope

The existing `validateRequest` middleware and Zod utility are retained. The
current production routes accept no body, query, or route parameters that
influence business logic (`GET /api/health` and authenticated `GET
/api/v1/me`), so no route-specific schemas were invented. Body-parser limits
and error mapping apply before route handling. When write or parameterized
routes are introduced, they must attach strict schemas before service calls.

## Authentication and database boundary

The authentication implementation remains unchanged: `jose` validates ES256,
issuer, audience, expiry, and required claims. Profile lookup still uses the
verified JWT subject, forwards the original user bearer token, uses the
publishable key, and rejects redirects. No service-role key or database
administrative credential was added. No migration or RLS policy was executed
or modified. These are source-level checks; this work did not connect to
Supabase or independently verify deployed RLS behavior.

## Deployment limitation

The default `MemoryRateLimitStore` is process-local. Requests distributed over
multiple replicas can receive separate quotas. No deployment topology or
shared store is established by this repository. A shared store should be
provided through the `RateLimitStore` interface if coordinated multi-instance
limits are required. Do not enable Express proxy trust until the exact trusted
proxy topology and hop count are known.

## Verification boundary

Unit/security tests run in-process with local test fixtures. The live Supabase
integration suite was not run. No hosted Supabase service, database, migration,
or deployment configuration was accessed.
