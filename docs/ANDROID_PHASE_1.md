# Vazhikatti Android development build

The `feature/native-mobile-app` branch packages the existing React app with Capacitor Core, CLI and Android **9.1.1** and Share plugin **9.0.2**. The app label is **Vazhikatti** and the provisional ID is `com.vazhikatti.app`. Confirm ownership and availability in the store consoles before creating permanent listings or sign-in registrations.

## Build on GitHub Actions

1. Commit the reviewed Phase 1 files on `feature/native-mobile-app` and push that branch to GitHub. The feature-branch push triggers **Android debug APK**. GitHub exposes **Run workflow** for manual dispatch once the workflow exists on the default branch. When that control is available, select `feature/native-mobile-app`.
2. Open the successful run under **Actions → Android debug APK**. Under **Artifacts**, click **vazhikatti-debug-apk** and extract `app-debug.apk` from the downloaded ZIP.
3. Transfer the APK to your Android phone. Open it in the phone's file manager, allow installs from that source if Android prompts you, then install and open **Vazhikatti**. Android 8.0 (API 26) or newer is required, with an updated Android System WebView.
4. With Android Platform Tools installed, you can instead connect an authorized USB debugging device and use `adb install -r app-debug.apk`. If an existing app has the same ID with a different signing key, keep that install and its data until you decide how to replace it.

The workflow uses Node 24, Temurin JDK 21, the project's Gradle 9.8.2 wrapper, Android Gradle Plugin 9.4.1, SDK Platform 37.0, and Build Tools 36.0.0/37.0.0. It verifies debug signing and checks the archive contains the built frontend before uploading. Debug signing uses the runner's development key. Installing the artifact does not require Android Studio.

## Local build

With the SDK and JDK installed, run from the repository root.

```sh
cd frontend
npm ci
npm run sync:android
cd android
./gradlew assembleDebug
```

On Windows use `gradlew.bat assembleDebug`. The APK appears at `frontend/android/app/build/outputs/apk/debug/app-debug.apk`. Rebuild from the same signing environment if you need to install over an earlier debug APK.

## Files and runtime behavior

| Area | Files and changes |
| --- | --- |
| Packaging | `frontend/package.json`, `package-lock.json`, `vite.config.ts`, `capacitor.config.ts`, and `frontend/android/` add the native project, Gradle wrapper, manifest, activity and sync configuration. Android uses a separate Vite output, `dist-android`, with root-relative asset URLs and no `VITE_*` environment injection. Capacitor loads it at `https://localhost`. The web build retains its existing `dist`, version metadata and relative asset base. |
| Branding and permissions | `frontend/android/app/src/main/res/` and `frontend/scripts/generate_android_icons.py` use existing logo and maskable artwork for the launcher and splash. `ThemeContext.tsx` sets the native system-bar styles with app theme. The manifest grants internet and foreground coarse/fine location for the existing WebView geolocation bridge, disables app backup, and disallows cleartext traffic. |
| Platform behavior | `platform.ts`, `App.tsx`, `index.html`, `PWAContext.tsx`, `pwaService.ts`, `Navbar.tsx`, `ProfilePage.tsx` and `SettingsModal.tsx` suppress PWA install, worker registration and reload behavior in Capacitor. The web/PWA flow retains its existing installation and update entry points. |
| Network and sharing | `tripService.ts`, `geoapifyService.ts`, `InteractiveMap.tsx` and `ShareDialog.tsx` use a fixed HTTPS API for native, call existing map/search/reverse/routing proxy endpoints, remove the key shown in the map configuration UI, create canonical web share URLs and invoke the Android share sheet. Routes and trip logic still run through the existing React app. |
| Authentication | `LoginPage.tsx` and `SignupPage.tsx` keep the email flow and hide the browser Google flow on native. Native Google OAuth, secure token storage and ownership hardening are pending. |
| Build and Git | `.github/workflows/android-build.yml` automates the debug build. `.gitignore` excludes the native web output and signing/service files. This document records Phase 1 alongside the Phase 0 plans. |

## Validation and release blockers

- Cloud Linux produced a signed debug APK with `assembleDebug` and repeated the build from the lockfile. Android build tools verified its signature, app ID, label, SDK levels and packaged assets. The template's JVM unit test passed. The GitHub Actions workflow was inspected locally and awaits its first hosted run.
- Both frontend builds and the backend build passed. Frontend lint reported 56 warnings with zero errors. The frontend scripts returned the same 22 passes, 8 failures and 1 skipped Geoapify configuration check documented in [Phase 0 testing](MOBILE_TESTING.md). The API suites returned 23 auth/sharing, 11 collection and 28 mocked OAuth passes. The seeded persistence run again returned 20 passes and one failure for the absent `health.persistence.status` field.
- A browser with Capacitor Android detection emulated loaded the login screen and a cold `/s/:shareId` route. Native requests used the production service origin despite a local URL override. The existing web PWA registered its worker and rendered its cached login shell offline. The Phase 0 web nested-share issue with relative assets stays recorded in [Phase 0 testing](MOBILE_TESTING.md).
- The native API URL is `https://vazhikatti-06we.onrender.com`, the checkout's existing application default. Cloud egress denied live probes. The checked-in server already accepts the Android WebView origin `https://localhost` and exposes the relevant proxy endpoints. Production availability, deployed CORS and the PostgreSQL connection need a live check. The app uses ordinary HTTPS requests and retains the API's existing auth requirements.
- The public style proxy currently forwards upstream style JSON. Audit live tile, sprite and glyph URLs for exposed upstream credentials before release. Provider and backend key literals were checked against the native bundle. The web fallback, historical key rotation, ownership checks, backend CORS, password reset, Google sign-in and secure token storage remain documented in [the security audit](MOBILE_ARCHITECTURE.md).
- The tracked backend runtime and seed JSON still contain account and trip fields. Phase 1 preserved them byte-for-byte and bundles only frontend assets. Keep production account data, provider secrets and keystores out of the app and build workflow.
- Android hardware testing remains pending for live auth, maps, GPS, sharing and system bars. Phase 1 is a debug build for development.
