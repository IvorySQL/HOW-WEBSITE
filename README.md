# HOW 2027

Bilingual conference site built with Next.js 16, React 19, Tailwind CSS and Supabase.
The conference runs April 16-18, 2027 in Jinan.

## Local Development

```bash
npm install
npm run dev -- --port 3017
```

Configure `.env.local` using the variable names in `.env.example`.
`NEXT_PUBLIC_CONTENT_MODE=supabase` reads actual published content.
For an isolated visual preview, explicitly set `NEXT_PUBLIC_CONTENT_MODE=mock`
at **both build and start time**:

```bash
NEXT_PUBLIC_CONTENT_MODE=mock npm run build
NEXT_PUBLIC_CONTENT_MODE=mock npm run start -- --port 3018
```

Mock changes stay local and do not simulate real publication. Production must
use `NEXT_PUBLIC_CONTENT_MODE=supabase` and valid Supabase public credentials.
Never add a service-role key to `NEXT_PUBLIC_*` variables.

## Docker Deployment

With Docker Compose installed, configure `.env.local` from `.env.example` with
public Supabase credentials and your HTTPS `SITE_URL`, then run:

```bash
make build  # Build the Docker image
make up     # Start in the background at http://127.0.0.1:3027
make down   # Stop and remove the container (keeps the image)
```

The commands load `.env.local` when present; exported shell variables take
precedence. Use `ENV_FILE=.env.production` with each command to select another
file. Set `HOST_PORT` or `BIND_ADDRESS` to override the host port and binding.
After code or build configuration changes, run `make build` followed by `make up`
to replace the running container. `make up` does not build automatically.

The root `Dockerfile` builds the full Next.js server, including auth, registration
and admin. See [Docker deployment](docs/DOCKER_DEPLOYMENT.md) for build arguments,
reverse proxy setup and verification on the 2026 server. Docker deployment does
not migrate Supabase or change the existing Vercel build.

## Database Setup

For a new Supabase project, apply `supabase-schema.sql` once. For an existing
project with the original schema, use
`supabase/migrations/20260929000100_content_publication_workflow.sql` instead.
Do not apply both paths to the same database. This migration is additive to
the original schema; it is not a standalone bootstrap migration.

After either bootstrap path, apply
`supabase/migrations/20261009151924_registration_integrity.sql` before deploying
the registration-integrity code. It rejects existing duplicate registrations
without modifying them; resolve those records explicitly before retrying.
Registration uses a confirmed account email, an active ticket and a matching
invitation where required. Phone numbers are format-validated but their
ownership is not verified: real SMS integration remains deferred.

The migration hides invitation-code lists from ordinary users, adds guarded
lookups and blocks forged registration fields through the Data API. Cancellation
and restoration reuse the user's existing registration rather than creating
another one. Administrators retain ticket and check-in management.

Admin access comes from the trusted `profiles.role` column. Promote the intended
account from a trusted database console, not through signup metadata. Ordinary
accounts cannot change their own role.

Account disabling is available under **Admin → Accounts** after applying
`supabase/migrations/20261229230000_disable_accounts.sql` and deploying the app.
Set `SUPABASE_SECRET_KEY` in the server runtime environment to this project's
Supabase secret key (a legacy service-role key also works). Never give it a
`NEXT_PUBLIC_` prefix or pass it as a Docker build argument. Docker Compose passes
it at runtime; on Vercel, configure it for the deployment environment and redeploy.
The migration depends on the preceding profile and API privilege fixes.

Disabling requires a reason and preserves the account and its records, including
an audit entry naming the administrator. Self-disable is rejected; disabled
administrators do not count toward last-admin protection. The database immediately
blocks further authenticated data access, including requests using existing tokens;
the server then applies a 100-year Supabase Auth ban to block sign-in. If Auth or
confirmation fails, the account remains blocked and the UI shows **Retry disable**.
Only a confirmed Auth ban is shown as fully disabled. Existing in-flight requests
and previously downloaded data cannot be recalled. Public pages and public asset
URLs remain accessible anonymously. This feature does not prevent someone from
registering a different account, and it has no re-enable control.

Future RLS-enabled tables with authenticated access must also include the
restrictive active-account policy installed by this migration. New privileged
user-facing functions must check `private.account_is_active()` or use an existing
guard such as `private.is_admin()` or `private.group_actor()`.
Database regression checks are in `scripts/verify-account-disabling.sql`; run only
against an isolated, fully migrated test database with no existing administrators:
`psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -c 'SET how.isolated_test=true' -f scripts/verify-account-disabling.sql`.
The fixtures and checks run inside a transaction that rolls back.

Migration filenames match production history, including the two July security
migrations restored from production statements. Do not replay those migrations or
the already-applied registration SQL to repair a filename mismatch. Fresh projects
must create the base schema first; this migration folder is not a standalone bootstrap.

Avatar uploads also require
`supabase/migrations/20261010094629_avatar_storage_ownership.sql`. This adds ordinary
user INSERT/SELECT/DELETE access only to owned `avatars/<user-id>/<filename>` objects
in `conference-media`, without UPDATE/upsert access. Administrator media access and
public asset URLs are retained. This migration is already applied in production;
ordinary-user upload, replacement and failure cleanup were verified with temporary
accounts, then all test accounts and files were removed. See `docs/STATUS.md`.

## Content Publishing

### Ticket, Channel and CFP Configuration

`/admin/tickets` manages custom bilingual ticket names/descriptions, free/code
flags, activation and display order. Channels have a custom code/name, linked
ticket and activation switch. These changes take effect when saved.

`/admin/settings` manages CFP activation, an inclusive Beijing-time deadline,
allowed session types, bilingual instructions/review notes and contact email.
New proposals use one language and a required speaker snapshot. Talk and lightning
talk are fixed at 30 and 5 minutes respectively; workshop and panel offer 30, 45
or 60 minutes. Saved proposals remain readable and idempotent retries recover the
original submission after closure. See [CFP and notifications](docs/CFP_NOTIFICATIONS.md)
for the two new migrations and notification or email-export workflow.

Apply `supabase/migrations/20261014083201_cfp_settings_enforcement.sql` before
deploying this feature. It validates published CFP settings and enforces ordinary
user inserts against the current release. It does not change existing proposals
or administrator program-management permissions. As of 2026-10-14 this migration
is applied in production; see `docs/ADMIN_CONFIGURATION.md` and `docs/STATUS.md`.

Other operational content is edited under Page content in `/admin/settings`:
venue/contacts, home sections, about, attendee guide, sponsor recruitment, FAQ,
privacy and conduct. Bilingual blocks support links/images, adding, removing,
ordering and visibility. Plain text is escaped; raw HTML is not supported.
Special contact addresses fall back to the general contact email when blank.
Use HTTP(S) URLs with an ASCII/punycode hostname or site-relative paths for media
and documents. Layout and visual styles remain code-owned.

`20261014083206_managed_site_content.sql` validates the same typed content contract
at publication time using pg_jsonschema. Both new migration filenames match actual
production history; existing business rows and release pointers were not changed.
FAQ refreshes the published snapshot when opened or when navigating while open.

### Publication Model

- Speakers, approved sessions, sponsors and news are saved as drafts. Explicit
  publish copies them into public projections. Editing a published draft does
  not change its public snapshot until republish.
- Sessions require a published speaker. CFP approval and website publication
  are separate states. Unpublish removes the public projection, not the draft.
- Agenda slots are a workspace. `Publish complete agenda` validates every slot
  and creates one immutable, complete release with embedded session/speaker data.
- Settings use the same draft/release model. Save the draft before publishing.
  Current release, pending changes and release history are visible in the admin.
- Rollback switches the current agenda/settings release without rewriting its
  payload or changing the workspace drafts. Republish creates a new version.

Public readers return `ready`, `empty` or `error`. Settings defaults are used
only for an empty release history. Query failures show an unavailable state;
they never reveal drafts or switch to mock content.

Published projections and release history are not directly writable through
the authenticated Data API. Public invoker RPCs delegate to private,
administrator-guarded writers. The private schema must not be exposed by the
Data API. Release writers lock their source tables while validating/copying.

## Verification

```bash
npm test
npm run lint
npm run build
```

The development lint dependency `fast-glob` is a private local adapter backed
by tinyglobby, avoiding the vulnerable micromatch/braces dependency chain.
See `tools/next-lint-glob/README.md` for its limited API and removal criteria.
Keep that directory and the lockfile together; `npm ci` validates installation.

Database behavior tests are in
`supabase/tests/database/content_publication_rls_test.sql`. Run them with
`supabase test db` against an isolated migrated project. A PostgreSQL-only
substitute needs the Supabase `anon`/`authenticated` roles, `auth.users`,
`auth.uid()` and pgTAP; this validates SQL/RLS, not the full Auth/Data API stack.
`npm run test:db:concurrency` checks that publication blocks competing draft
edits and serialises publishers in the local PostgreSQL container. Override
`PUBLICATION_DB_CONTAINER` and `PUBLICATION_DB_NAME` for another isolated local
test database. Its generated account is removed and publication changes roll back.

Local visual checks use **ego-lite**, reusing the current TaskSpace:

```bash
EGO_TASK_SPACE_ID=4 EGO_BASE_URL=http://127.0.0.1:3019 EGO_ROUTES=/ EGO_EXPECT_CONTENT_STATE=ready npm run test:e2e:ego
```

Replace the space id and preview URL with the current authorized TaskSpace
and local server. Omit `EGO_ROUTES` to check all five publication routes.
The verifier checks routes in English/Chinese, light/dark,
desktop/mobile, including text contrast, page overflow, images and runtime
errors. Screenshots default to `/private/tmp/how-publication-qa`.
Set `EGO_EXPECT_CONTENT_STATE=error` for a missing/unavailable data source,
or `empty` for an isolated database with no public content. `EGO_ROUTES` can
select a comma-separated subset. The verifier leaves the TaskSpace active;
finish it once the full review is complete, retaining only the result tab.

`tests/e2e/publication.spec.ts` is an optional CI journey against a disposable
Supabase project. Configure all `PUBLICATION_TEST_*` variables, explicitly set
`PUBLICATION_TEST_ISOLATED_PROJECT=true`, and build the app against that same
project. Use a trusted existing test administrator. The service-role key is
used only by the Node test for cleanup; it is never sent to browser code.
Without this configuration the journey is skipped, not considered verified.

The same isolated test credentials can run the Auth/Data API lifecycle without
launching a browser:

```bash
node --env-file=.env.local scripts/verify-publication-api.mjs
```

This requires empty speaker/session/agenda draft tables. It checks draft
isolation, item publication and withdrawal, complete releases, rollback, and
direct-write denial. Only its generated rows are deleted, and the original
settings draft and release are restored. Browser clicks still need a separate
ego-lite verification; an API pass does not stand in for that check.
Test-client logout uses local scope to preserve other sessions of the same
test administrator, including the browser review session.

`scripts/verify-registration-integrity-api.mjs` uses the same isolated
`PUBLICATION_TEST_*` credentials and requires a localhost database. It checks
identity/ticket/code enforcement, direct API bypass attempts, eight concurrent
submissions, cancellation/restoration and admin check-in/undo. Generated rows and
accounts are cleaned up. `REGISTRATION_QA_KEEP_FIXTURES=true` preserves a private
fixture for browser QA; run with `REGISTRATION_QA_CLEANUP=true` afterward.
`EGO_TASK_SPACE_ID=<active-id> node scripts/verify-registration-integrity-ego.mjs`
checks populated registration and CFP pages in eight language/theme/viewport
combinations each. The browser account must already be signed in.

`scripts/verify-cfp-auth-api.mjs` also requires isolated localhost
`PUBLICATION_TEST_*` credentials. It creates synthetic accounts and checks login,
CFP validation/ownership, eight concurrent retries and committed-response-loss
recovery. `CFP_QA_KEEP_FIXTURES=true` retains a private fixture for browser review;
`CFP_QA_CLEANUP=true` removes those accounts and their proposals afterward.
`EGO_TASK_SPACE_ID=<active-id> node scripts/verify-cfp-auth-ego.mjs` uses that fixture
and a local preview (default port 3025) for 12 interaction checks and 24
language/theme/viewport/route combinations. It does not test real email delivery.

```bash
PLAYWRIGHT_BASE_URL=http://127.0.0.1:3018 npm run test:e2e
```

Playwright CI uses its installed Chromium, with no hardcoded Google Chrome
application path. Local review in this workflow uses ego-lite instead.

## Production Boundary

Sign-in and account creation use Supabase email magic links (`signInWithOtp`) or
Google at `/auth/login`. Existing `/auth/register`, `/auth/forgot-password`, and
`/auth/resend-confirmation` links open the same passwordless form. The old password
signup API returns 410. Email requests pass through `/api/auth/magic-link` to
record privacy consent and preserve the browser's PKCE challenge.

Enable Email sign-in, new user signups, and Google in the site's Supabase project.
Add each deployed site's `/auth/callback` URL to the Auth redirect allowlist.
The Magic Link and Confirm Signup email templates should contain
`{{ .ConfirmationURL }}` so both existing and new users receive a clickable link.
Open PKCE email links in the browser that requested them. The callback also
supports `token_hash` with `type=magiclink` or `type=email` for custom templates.
The legacy password reset callback remains available for previously sent emails.
Real email delivery and Google provider configuration require a deployed smoke test.
See `docs/STATUS.md` for current release status and remaining verification gaps.

Review the local screenshots and verification results before production work.
Production migration, pushing the branch and deploying require a fresh explicit
confirmation. Push with `faweizhao26`, not the local machine's other account.
Keep database verification, browser QA and deployment status distinct.

## Admin email notifications

Apply `supabase/migrations/20261218010000_email_notifications.sql` after the existing
migrations. Configure these server-only environment variables before sending:

- `RESEND_API_KEY`: a Resend API key with permission to send email.
- `RESEND_FROM_EMAIL`: a sender on a verified Resend domain, for example
  `HOW 2027 <notifications@example.com>`.
- `SITE_URL`: the production HTTPS origin used for `{profile}` links.

The email tab on `/admin/notifications` filters sessions by accepted, confirmed,
waitlisted, rejected, or pending review status. Each primary, guest primary, or
co-speaker has a separate selectable entry per session. Withdrawn proposals are
excluded. Missing or invalid addresses remain visible but cannot be selected.
Templates support `{title}`, `{name}`, `{email}`, and `{profile}` in the subject
and plain-text body. The profile link opens `/profile`; it requires sign-in and
does not grant account access or expose another person's profile. The existing
in-app notification workflow is available in its own tab.

Preview is required before sending, followed by a final confirmation dialog.
The server rebuilds the selected recipients and rejects a changed preview. Up to
1,000 messages can be selected per send; they are sent individually in Resend
batches of 100. Saved history includes the exact personalized messages, provider
IDs, and progress. “Sent” means accepted by Resend, not confirmed inbox delivery.
No delivery webhooks are configured by this feature.

Retry interrupted sends from history instead of composing a duplicate. Retries
skip saved successful batches and reuse the original payload and Resend
idempotency keys. A two-minute lease prevents simultaneous sends; retries stop
23 hours after creation, before Resend's 24-hour idempotency window expires.
After that, reconcile the job in Resend before creating a new send.
See [Resend batching](https://resend.com/docs/api-reference/emails/send-batch-emails)
and [idempotency](https://resend.com/docs/dashboard/emails/idempotency-keys).

Tests: `tests/email-notifications.test.mjs` covers selection, rendering, partial
failures, and safe retries. `tests/e2e/email-notifications.spec.ts` intercepts the
email API and checks the UI without sending mail; run it against a local server
configured with placeholder Supabase values (mock mode). Use Node 22 or newer
for the repository's TypeScript tests. Production migration and live Resend
sending still require deployment verification.

Guest CFP submissions send an automatic receipt to the submitted contact email
using `RESEND_API_KEY` and `RESEND_FROM_EMAIL`. Apply
`supabase/migrations/20261218020000_guest_cfp_receipt.sql` before deploying this
feature. The receipt uses the saved speaker name, proposal title and contact
email, and links to `https://ivorysql.io/profile`. It is sent only after the
proposal is saved; co-speakers and signed-in submissions do not receive this
automatic guest receipt. Email failures do not undo the proposal, and the success
screen explains when email sending could not be confirmed.

Receipt requests reuse a proposal-specific Resend idempotency key. Temporary
failures are retried up to three attempts. The database verifies the full matching
submission before releasing receipt details, and suppresses receipts for reviewed
or withdrawn proposals and retries more than 23 hours after submission, keeping
retries inside Resend's 24-hour duplicate-protection window. This is an immediate
send with bounded retries, not a background email queue. If all attempts fail,
server logs record `guest_cfp_receipt_failed` with the proposal ID and a safe error
code; an administrator can follow up through email notifications.

Apply `supabase/migrations/20261218030000_guest_cfp_profile_on_signin.sql` to fill
empty profile fields when verified sign-in claims matching guest submissions.
The newest nonblank guest values supply name, organization, job title, and the
appropriate English/Chinese biography. Stored guest JPEGs become profile avatar
data URLs. Existing profile values are preserved; an email-address default name
is treated as a placeholder. This runs only for newly linked guest submissions,
not proposals already linked before the migration. Later sign-ins do not restore
fields the user has cleared. Verify against a migrated test database with
`psql "$TEST_DATABASE_URL" -f scripts/verify-cfp-account-linking.sql`; the script
rolls back its fixtures.
