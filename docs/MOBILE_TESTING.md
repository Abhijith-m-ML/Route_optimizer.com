# Vazhikatti mobile testing

## Phase 0 baseline

Checked `f1870dd` in Cloud Linux with Node 24.22.3 and OpenJDK 21. Browser checks used headless Chromium, including a mobile emulation preset. They establish a web baseline.

| Check | Observed result |
| --- | --- |
| `npm --prefix backend run build` and `npm --prefix frontend run build` | Both passed. Vite reported its native config-loader compatibility warning and a large chunk warning. |
| `npm --prefix frontend run lint` | Completed with 56 warnings and exit code 0. |
| API auth, trip collections and Google OAuth suites | 23 auth/sharing scenarios, 11 collection scenarios and 28 Google OAuth validation scenarios passed using a disposable local JSON runtime. OAuth validation used local fixtures/mocks. |
| `test_database_persistence.mjs` | 20 checks passed, 1 failed. The test expects `health.persistence.status` to equal `protected`. The current health handler omits the `persistence` property. The failure reproduced with an explicit isolated `DATA_DIR`. |
| Frontend scripts | 22 passed, 8 failed and 1 was skipped, counting the two scripts that needed a rerun from `frontend/` by their corrected outcomes. Many scripts assert source strings and older UI assumptions. Source assertion failures need behavioral confirmation before fixing expectations. |
| Production bundle in local Chromium | On a mobile-emulated viewport, login rendered, the service worker took control, and login rendered again after an offline reload. A fresh `/s/phase0sample` visit fetched JavaScript from `/s/assets/` with a 404 and received HTML for its stylesheet. This is a local built-site reproduction. Production routing still needs verification. |
| Earlier onboarding browser check | Chromium reached the local API for account registration and opened the dashboard. This used the same checkout and local JSON storage. |
| Live services and hardware | The Geoapify integration script was skipped because it expects private environment files. Production Google OAuth, real PostgreSQL, production link association, Android hardware/builds and iOS simulator/hardware/builds remain unverified. |

The failing frontend scripts are `test_first_time_ux.mjs`, `test_polarsteps_mobile_experience.mjs`, `test_responsiveness.mjs`, `test_route_optimization_popup.mjs`, `test_search_page.mjs`, `test_shared_trip_invitation.mjs`, `test_simplify_map_header_and_auto_save.mjs`, and `test_trip_plan_separation.mjs`. The location-naming script passed from `frontend/`. The repo's `test_postgres_integration.mjs` reads data files and schema source. A separate integration test against a disposable PostgreSQL instance is necessary for actual persistence and sync validation.

## Repeatable local checks

From the checkout root, use locked installs and build both apps. Run source scripts from the repository root unless they expect `src/` under the current directory.

```sh
npm --prefix backend ci
npm --prefix frontend ci
npm --prefix backend run build
npm --prefix frontend run build
npm --prefix frontend run lint
node frontend/src/tests/test_mobile_responsiveness.mjs
(cd frontend && node src/tests/test_smart_location_naming.mjs)
```

Run stateful backend tests from a disposable copy. The backend writes legacy JSON beside the running package even if `DATA_DIR` points elsewhere. Use synthetic accounts, isolated data directories and non-production credentials. Keep each suite's exit status.

```bash
set -e
backend_test_runtime="$(mktemp -d)"
trap 'rm -rf -- "$backend_test_runtime"' EXIT
cp -R backend/dist backend/package.json \
  backend/test_auth_api.mjs backend/test_trip_collections_api.mjs \
  backend/test_google_oauth.mjs "$backend_test_runtime/"
ln -s "$PWD/backend/node_modules" "$backend_test_runtime/node_modules"
cd "$backend_test_runtime"
node test_auth_api.mjs
node test_trip_collections_api.mjs
node test_google_oauth.mjs
```

## Acceptance matrix for implementation

| Workflow | Checks |
| --- | --- |
| Web and PWA | Compare desktop and narrow mobile layouts. Verify direct routes including a cold `/s/:shareId` load, authenticated flows and same-origin/static asset handling. Verify install, offline shell, update waiting/activation, cache cleanup and upgrade. Confirm web sign-in and existing public links remain compatible. |
| App bundle and navigation | Install offline, cold start from bundled assets, inspect that no PWA worker registers, and check WebView stays on the bundled origin. Cover Android back, gesture/three-button navigation, status bars, display cutouts, iOS home indicator, landscape, keyboard and focus. Verify bottom nav order, Optimize centering and trip/sheet/modal scrolling. |
| Identity and API | Sign in with the same test account across web, Android and iOS using a test tenant. Verify email, Google cancellation and success, callback expiration and single-use handling, process restart, logout, revoked sessions, accounts changing and absence of credentials in network logs/link payloads. Test rejection of unauthorized ownership changes in local or staging fixtures. Verify PostgreSQL commit/restart behavior with backups and schema migration. |
| Location and maps | Real Android/iPhone walking or route fixture. Test precise/approximate, denied/revoked permission, system location off, stale GPS, toggle off and app background. Confirm latitude/longitude remain exact to the fix when the name is edited, Current Location is first, and add stays on Search. Exercise map rendering, pinch/pan/zoom, popups, rename/remove, turn-by-turn plan/stats, starting point, separate trips and All Trips, and OS navigation handoff. |
| Share and import | Outbound shares are public HTTPS URLs. Test installed and absent app, cold/warm launch, auth-required import, revoked links, multiple deliveries and unsupported text or URLs. Verify supported Google Maps inputs from Android's share sheet and the iOS extension if shipped. Confirm one user action yields one import. |
| Offline and updates | Go offline, restart, edit supported trip operations and reconnect. Test lost responses, retry after process death, remote edits, deleted records, session expiry, account changes and store upgrade migrations. Check duplicate prevention in PostgreSQL and offline/pending/conflict labels. Keep offline map capability claims limited to what is validated. |
| Performance | Capture cold/warm startup, initial map render, memory while switching tabs/collections, route requests per action, and geolocation use during foreground and background. Use release builds on representative devices, record OS/WebView versions and compare against Phase 1 baseline before setting release limits. |

For every phase, record the commit, commands, device and OS, build type, counts, failures and skipped checks. Distinguish static assertions, desktop browsers, browser emulation, Android emulators, iOS simulators and physical devices. End-to-end OAuth callbacks, WebView map rendering, GPS, system share, store upgrades and signing need platform evidence.
