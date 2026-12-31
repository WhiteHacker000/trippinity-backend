# Phase 2.7: Local Supabase Integration Testing

## Architecture

The opt-in suite runs the existing Express application and does not mock the JWT verifier, the profile service, Auth, JWKS, or PostgREST. It obtains users and access tokens from local Supabase Auth, verifies tokens against local JWKS, and resolves profiles through the existing user-scoped PostgREST service and RLS policies.

The five profile states are built with the Auth-user profile trigger, `select_account_type`, permitted self-profile updates, and `complete_onboarding`. All setup requests use the test user's access token and the publishable/anon API key. No service-role key, direct SQL, RLS bypass, reset, or migration is used.

The normal `npm test` configuration excludes `tests/integration/`. Only `npm run test:integration` selects this suite.

## Local environment requirements

- Local Supabase API at `http://127.0.0.1:54321`.
- Auth and the local ES256 JWKS endpoint available at `http://127.0.0.1:54321/auth/v1/.well-known/jwks.json`.
- The Phase 1A schema and migration already applied locally, with PostgREST exposing `public`.
- Email/password signup enabled locally and returning a session without requiring an email confirmation link.
- `SUPABASE_PUBLISHABLE_KEY` set in the invoking shell to the local publishable or anon key. The suite rejects known service-role key forms and never prints this variable.
- Explicit `TRIPPINITY_INTEGRATION_TESTS=1` opt-in.

The integration Vitest configuration pins `SUPABASE_URL`, JWKS URL, issuer, and audience to the specified loopback project. It does not read project references from a hosted configuration. The test setup rejects any other endpoint values before importing the application.

Integration HTTP calls use `redirect: 'error'` and a local fetch helper that rejects non-`127.0.0.1` HTTP origins. This covers Auth signup, user-scoped PostgREST calls, and Auth/JWKS preflight. Profile-service requests carrying the original user Bearer token also use `redirect: 'error'`; redirect failures map to the existing safe profile-service 503 without returning upstream response contents. jose 5 retrieves JWKS with Node `http.get`/`https.get`, which does not follow redirects; non-200 JWKS responses map to the existing safe JWKS 503. Tests cover 301, 302, 303, 307, and 308 from a local endpoint to another loopback port. External HTTPS hostname coverage uses a controlled fetch transport and a local JWKS endpoint advertising `https://example.com`; no external request or DNS lookup is made.

Example invocation (supply the local key through the shell or a temporary, untracked environment source):

```sh
TRIPPINITY_INTEGRATION_TESTS=1 \
SUPABASE_PUBLISHABLE_KEY="$SUPABASE_PUBLISHABLE_KEY" \
npm run test:integration
```

No backend `.env` file is required or created.

## Scenarios

The suite creates isolated Auth users with generated `phase27-<UUID>@example.invalid` email addresses and tests:

- Roleless, traveller-incomplete, planner-incomplete, completed-traveller, and completed-planner profiles through `GET /api/v1/me`.
- Invalid signature rejection and real-verifier rejection under incorrect issuer and audience configuration.
- User-scoped own-profile access and RLS denial of a second user's profile. It also supplies a different `userId` query value to `/api/v1/me` and confirms the JWT subject remains authoritative.
- Safe HTTP 503 responses when a real verifier cannot reach a loopback JWKS test port and when PostgREST is pointed at an unreachable loopback test port. These cases use isolated child backend processes and do not stop or alter local Supabase.
- Redirect tests reject 301, 302, 303, 307, and 308 to another loopback port, reject a cross-origin HTTPS target without connecting, and verify the profile service returns its safe 503.

## RLS strategy

Every fixture mutation uses its own Auth access token and the publishable/anon key. Role selection and completion call the migration's authenticated RPCs; updates target the same user's row. A direct PostgREST query using user A's JWT and user B's UUID must return no rows. The normal backend profile service also queries with the verified JWT and returns the profile resolved by that RLS context.

## Credential handling

The suite requires a publishable/anon API key from the local environment. It does not request or use a service-role key. Passwords, access tokens, and API keys are held in process memory and are not printed. Assertions and helper errors report status codes or safe API messages only. The child backend gets an explicit allowlist (`NODE_ENV`, `PORT`, the Supabase URL/JWKS/issuer/audience, the publishable key, the opt-in flag, and log level); administrative database and unrelated parent environment variables are excluded.

The child receives only a fixed environment allowlist: `NODE_ENV`, `PORT`, the Supabase URL/JWKS/issuer/audience, the publishable key, the integration opt-in flag, and `LOG_LEVEL`. The environment-isolation test spawns a minimal Node process using the same builder as the integration suite. It checks only boolean presence for required variables and sentinels representing administrative and unrelated variables, and restores the parent environment in a `finally` block. Child startup has bounded readiness and shutdown handling. Startup errors, early exit, malformed readiness output, timeout, and unexpected launcher rejection are tested. Failed startup attempts are terminated when a PID exists and process closure is awaited; normal termination escalates from SIGTERM to SIGKILL after a bounded grace period.

## Cleanup

The migration grants no user-scoped Auth-user deletion capability and the test harness intentionally does not use administrative credentials. Test users are therefore retained. Their generated `phase27-<UUID>@example.invalid` email addresses identify them for local inspection. The test does not delete existing users or alter existing seed data.

## Results

Post-remediation checks run on 2026-12-30:

- Unit and security regression suite: 177 passed, 0 failed. This includes local redirect, JWKS redirect, profile service, lifecycle, and environment-isolation tests.
- TypeScript typecheck: passed.
- Production build: passed.
- `npm audit` and `npm audit --omit=dev`: each reported 0 vulnerabilities.
- `git diff --check`: passed.
- The live local-Supabase integration suite was not rerun after remediation. It creates five new Auth users that are retained by design; a rerun was not needed for the targeted HTTP and process changes.

Expired signed-token and missing-profile scenarios remain untested for the reasons below; they are not counted as passed.

## Known limitations

- A signed expired access token cannot be created safely without private signing material; waiting for a real token to expire is not practical. The suite therefore does not claim real-token expired-token integration coverage. Expiration behavior remains covered by the isolated JWT verifier unit tests.
- The Auth-user trigger always creates a profile, and the migration grants no user-scoped delete permission. A missing-profile state cannot be manufactured without bypassing safeguards, so it is not tested here.
- Local signup must return a session directly. The suite does not use administrative Auth APIs or email inbox access to work around confirmation settings.
- No unsupported-algorithm integration token is created because that would require signing test material. The verifier's ES256-only behavior and safe `UNSUPPORTED_TOKEN_ALGORITHM` classification remain covered by isolated JWT verifier unit tests; this is not claimed as a Phase 2.7 integration scenario.

## Hosted Supabase

The suite pins all targets to `127.0.0.1`, rejects non-local configuration, and does not link, deploy, migrate, or modify hosted Supabase.
