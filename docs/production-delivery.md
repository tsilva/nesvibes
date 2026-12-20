# Production delivery

The browser and server use the full deployed Git commit as the Sentry release. Vite embeds only a validated SHA from the hosted build. Local builds without one omit the release.

A successful `CI` completion for a push to `main` triggers `.github/workflows/production-delivery.yml` through `workflow_run`. After checking which files changed, the workflow calls the shared `nesvibes.yml`, which runs every stage below. After secret scanning, it calls the trusted workflow in public `tsilva/.github`, pinned to a reviewed full commit SHA. The privileged job checks out only the shared implementation, rechecks the same latest main commit's already successful CI, and syncs its fixed Production allowlist. A separate GitHub Actions job builds the exact commit, stages its prebuilt artifact on Vercel, verifies that deployment, then promotes it to production. Vercel's automatic Git deployments remain disabled so they cannot race synchronization.

Automatic delivery accepts only successful main-push CI from this repository,
for the same SHA as the delivery run and the current head of `main`. The CI
workflow path, immutable repository IDs, run ID and rerun attempt are checked
again against GitHub before secret access. Failed, cancelled, forked, stale or
superseded runs cannot deploy. Manual and secret-change relay dispatches remain
available, but fail immediately if the latest exact-commit CI is not already
successful. CI artifacts and caches are not imported into the trusted sync job.

Infisical remains the source of application secrets. The shared GitHub reader has Viewer access to the assigned production vaults, and the completed rollout requires its server-side OIDC policy to match the exact approved reusable workflow revision, caller repository IDs, owner ID, main branch and Production context. The trusted `apps.json` selects the source vault and destination from the immutable caller repository ID; app files and inputs cannot change that mapping. The reader itself can access all assigned vaults inside the trusted job. The Infisical reader token stays in the trusted job, which sends the allowlisted values only to their configured Production destination. The Vercel broker reads the registered Production deployment credential inside the trusted job.

The pinned shared source and [trust contract](https://github.com/tsilva/.github/blob/c262be7b75fe4654c170eb5e13240808a70b9936/.github/actions/production-delivery/README.md) are authoritative. App repositories retain only the pinned caller workflow. Source/destination mappings, credential handling and boundary tests are maintained centrally; no app code executes in the privileged job.

The workflow does not run on pull requests or forks, export `.env` files, upload secret artifacts, delete secret variables, or change preview/development variables. All required source keys and destination targets are checked before writes. Failed CI or sync prevents deployment. Existing production remains live on failure.

Automatic secret-change delivery uses a standalone Cloudflare Worker with a private GitHub App, independent of application deployments. Each vault's signed General webhook is restricted to `prod`, `/`, and `secrets.modified`. The relay receives event metadata and never fetches application secrets. It verifies raw-body HMACs and timestamps, stores pending routing metadata durably, coalesces bursts and retries dispatches during GitHub outages. A per-repository installation token starts only the fixed entry workflow on `main`. The relay endpoint is `https://production-deployment-relay.tsilva-production-delivery.workers.dev/infisical`. Webhook activation and per-app live verification are required before calling the automatic path operational.

Use **Actions → Production delivery → Run workflow → main** to recover after fixing a failed workflow. A relay acknowledgement confirms durable acceptance, and a GitHub dispatch acknowledgement confirms only that the run was accepted. Neither confirms deployment success. The daily cache audit is read-only and does not trigger a release. Deployment credentials expire after one year and need rotation before expiry.

Native Infisical syncs are disabled after this workflow has successfully replaced them. Updating a deployment credential in GitHub does not replace application keys in Infisical.

Production delivery classifies public settings through the pinned `configNames` list; all other allowlisted values remain write-only Secrets. Vercel’s Require Separate Values policy stays enabled: real Production secrets must differ from non-production values. Existing variables are updated by their exact Production IDs. A legacy Secret explicitly listed as public configuration is replaced only in Production because Vercel cannot convert it to Config in place; Preview and Development rows are preserved. Provider responses and credential values are never logged. A failed sync holds deployment; rerun delivery after fixing the named key at its source.

GitHub Actions builds bundle `PUBLIC_GOOGLE_ANALYTICS_ID`, `PUBLIC_SENTRY_DSN`, and `PUBLIC_SENTRY_ENABLED` into the browser assets. Update them through the same Production delivery workflow so changes are available to the new build. The server-only `SENTRY_DSN` and local runtime overrides keep their existing behavior.

## Staging a prebuilt deployment

`pnpm build` verifies that every bundled ROM catalog entry and its legal files
exist byte-for-byte in `.vercel/output/static` before a build can be deployed.
This gate checks the build artifact; a staged deployment still needs a game-load
smoke test to verify delivery through the hosting platform.

Keep `.vercelignore` exceptions for both source paths (`static/roms/...`) and
public paths (`roms/...`): Vercel filters the adapter's static output again after
the application build. Only the bundled licensed and public-domain libraries
are allowed through the general ROM exclusion.

Use **Actions → Production delivery → Run workflow → main** with **stage_prebuilt** selected to build and verify a Vercel deployment while production domains keep serving the live release. Leave the option clear for a production delivery.

Production builds remove Sentry's internal debug statements with the SDK's
`__SENTRY_DEBUG__` compile-time flag. Error capture, tracing, structured logs and
module-load recovery keep their existing configuration. Development retains SDK
diagnostics, and the hosted source-map upload checks remain enabled.

GitHub Actions seals the source maps from the exact Production build and removes them from the prebuilt deployment. The trusted shared upload job reads the central Sentry upload token from Infisical and confirms that Sentry processed the bundle before Production promotion. The build receives only public Sentry configuration.

## Initial browser module recovery

If the root layout module cannot load during initial hydration, the browser checks
SvelteKit’s published version before retrying. A confirmed newer deployment
permits one reload per original build version, recorded in session storage.
The check is bounded to two seconds; offline checks, blocked storage, unchanged
versions and repeated failures keep normal error reporting. Other module errors
retain the framework’s normal navigation behavior, so recovery does not reload
a running emulator because a route preload failed.
Recovered bootstrap rejections remain in Sentry with a handled mechanism and
`recovery: root-module-update`; failed recovery retains the original unhandled
error. The same recovery also runs before the hydration error boundary exists.

## Documentation-only changes

CI still runs on `main`. Before automatic delivery, GitHub compares the candidate
with the previous successful automatic run. Changes confined to Markdown under
`docs/` and the root documentation files listed in the workflow skip deployment.
The check considers both names of a renamed file. Mixed changes, missing history,
divergent commits and comparisons of 300 or more files follow normal delivery.
Manual and secret-change dispatches still require successful CI and bypass this filter.

## Cloudflare delivery

The hosted build marks the homepage and prerendered game pages with
`data-dpl-id="gha-<run>-<attempt>"`. Cloudflare caches anonymous HTML for
one day. Browsers revalidate. Keep cookies, authorization, range requests,
query strings, SvelteKit data and runtime configuration outside this policy.
Public pages advertise a preconnect to the R2 domain for Early Hints.
Preserve Smart Tiered Cache, Speed Brain, HTTP/2, HTTP/3 and negotiated
compression. Web Analytics follows the zone's regional exclusions.

After source map processing, the shared action places immutable SvelteKit
modules and styles under a digest of the complete graph on
`https://assets-nesvibes.tsilva.eu/site-assets/`. Bundled games and notices
use per-file SHA-256 paths. The original ROM URLs remain available.
Local user files stay in the browser. The upload Worker accepts only the
registered Production workflow and cannot overwrite existing objects.

The publisher uploads the sealed files, then checks every public URL through
a read-only edge monitor. The monitor accepts only short-lived GitHub OIDC
tokens from the registered release and cache workflows. It requests the two
public NESVibes hostnames without passing on credentials. Cache bypass tests
use fixed synthetic inputs. Keep the monitor separate from the bucket and the
publisher. It needs no storage, secrets or site routes.

Install the reviewed shared `.github/actions/nesvibes/monitor.mjs` as
`nesvibes-edge-monitor` with its single `__REVIEWED_SHA__` placeholder set
to the full shared commit. Update it with the other workflow pins. The checks
require the original response metadata, CORS origin, type, size and digest.
The monitor identifies itself on public requests. Only a Cloudflare 403
marked as a challenge triggers an independent request from the runner
using the same URL and probe inputs. If both observations are challenged,
the locked release browser checks that HTML probe in an isolated context.
It verifies the outgoing probe headers and inspects the response before
rendering. For Speed Brain, the browser checks both the game page and its
prefetch. Each must return HTTP 200 and a cache hit for the current release.
A challenge or prefetch refusal never counts as a pass.

When only verification runs again, the workflow confirms the original
promotion and hostname purge and requires two fresh cache hits for that
release. Only a new promotion can demonstrate another cache replacement.
Redirects and cookies still fail verification. Confirm the results over
public HTTPS after a rollout.

Pin the registered caller, cache check, asset verifier and hostname purge
to the same reviewed shared revision. Update the broker registration,
exact workflow trust and publisher revision together. Promotion requires
successful Sentry processing, public asset checks and cache preflight.
After promotion invalidate only `nesvibes.tsilva.eu`. Check the release
marker, browser cache policy, cache hits, CORS and game digests across
the sitemap. Select `cache_audit` for the same read-only daily check.

If invalidation fails, confirm the live alias before repeating a hostname
purge. For rollback, revert through a reviewed main commit and the same
delivery workflow. Preserve previous immutable assets for old tabs.
