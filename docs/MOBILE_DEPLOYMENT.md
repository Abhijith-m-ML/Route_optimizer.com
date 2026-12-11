# Vazhikatti mobile deployment

Phase 0 preparation. The native commands below apply after the projects are added and reviewed in Phase 1.

For the Android debug project and GitHub Actions download instructions, see [Android Phase 1](ANDROID_PHASE_1.md).

## Toolchains and identifiers

| Item | Baseline and requirement |
| --- | --- |
| Capacitor | npm listed `@capacitor/core`, `cli`, `android` and `ios` **9.1.1** as latest stable on 11 December 2026. The CLI package requires Node 24+. Node 24.22.3 is compatible with the existing Vite engine range and passed both app builds. Recheck supported versions at implementation and lock the matching core/CLI/platform versions. |
| Android | The 9.1.1 template uses minimum SDK 26, compile/target SDK 37, Android Gradle Plugin 9.4.1 and Gradle wrapper 9.8.2. Use an Android Studio release that supports that AGP, an SDK installation containing API 37 and compatible build/platform tools, and the AGP-compatible JDK selected in Studio. Cloud has OpenJDK 21. Android SDK, adb and native Gradle validation remain pending. Check Play's current target API and Android device coverage before release. |
| iOS | The 9.1.1 templates target iOS 16 and provide Swift Package Manager and CocoaPods variants. Use macOS with a supported Xcode/iOS SDK that meets Capacitor and App Store submission requirements. Prefer SPM when all selected plugins and extension dependencies support it. Use CocoaPods where required. Configure an Apple Developer team, development and distribution provisioning, Associated Domains, and App Groups/APNs only as needed. Phase 0 inspected the templates on Linux. iOS build and signing remain pending on macOS. |
| Application identity | Display name **Vazhikatti**, proposed ID `com.vazhikatti.app`. This is a valid identifier format. Availability and ownership require the owner's Google Play Console and Apple Developer/App Store Connect accounts. Confirm the exact ID, branding and ownership before creating permanent records, OAuth clients or domain associations. |
| Build output | `frontend/dist` becomes Capacitor's `webDir`. Use the bundled app with the canonical existing HTTPS API. Recheck production-like web and PWA builds separately, including nested routes. The HTTPS API URL and OAuth client IDs may be build configuration. Keep signing secrets, server/provider keys and PostgreSQL credentials on the server or signing infrastructure. |

Toolchain references for implementation. [Capacitor environment setup](https://capacitorjs.com/docs/getting-started/environment-setup) · [CLI 9.1.1 package](https://www.npmjs.com/package/@capacitor/cli/v/9.1.1) · [Android Gradle Plugin release and compatibility guidance](https://developer.android.com/build/releases/gradle-plugin) · [Apple submission requirements](https://developer.apple.com/news/upcoming-requirements/)

## Android commands after Phase 1

Begin at the repository root. Add or sync the platform only from `frontend/`. The Android SDK location may be set locally via Studio or `ANDROID_HOME`. Keep machine-specific SDK/signing settings out of Git.

```sh
cd frontend
npm ci
npm run build
npx cap sync android
npx cap open android
```

For a physical test device, enable USB debugging for that device, authorize the workstation and run/debug from Studio or run the CLI commands below. Build the debug APK with the Gradle wrapper.

```sh
# From frontend/
adb devices
npx cap run android
cd android
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Generate a signed AAB with Android Studio's **Generate Signed Bundle / APK** flow, or provision an approved release signing configuration from secure environment/CI inputs and run from `frontend/android/`.

```sh
./gradlew bundleRelease
```

Review `app/build/outputs/bundle/release/` for the release AAB. Verify upload-key signing and Play App Signing configuration before using the bundle. Debug APKs and release bundles have separate trust and distribution. Record signing certificate fingerprints without private keys and include the Play app-signing SHA-256 fingerprint in Digital Asset Links for store builds.

## iOS commands after Phase 1

On a Mac with Xcode and the chosen package manager, start at the repository root.

```sh
cd frontend
npm ci
npm run build
npx cap sync ios
npx cap open ios
```

In Xcode, select the correct team, bundle ID and simulator or registered iPhone. Confirm device permissions and associated domains, build and run. Configure a distinct extension ID and compatible provisioning if the incoming share extension ships. Select a generic iOS device, archive using **Product → Archive**, then validate signing and the archive in Organizer. Verify real-device behavior and distribution signing separately.

## Domain, OAuth and backend setup

- Serve `/.well-known/assetlinks.json` and `/.well-known/apple-app-site-association` from the verified public host. Check direct HTTPS status/content type and the absence of redirects or SPA HTML. Exact checked-in identifiers and release signing fingerprints/team IDs must match mobile entitlements. Scope share routes and OAuth handoff paths. Test installed app association and fallback when it is absent. [Android App Links](https://developer.android.com/training/app-links) · [Apple Associated Domains](https://developer.apple.com/documentation/xcode/supporting-associated-domains)
- Register the correct Google client type, signing identity/redirect and scopes for the selected system-browser flow. The backend verifies the result and issues the existing application session, with short-lived one-time handoff instead of passing that session in a URL. Keep callback allowlists and web client compatibility. [Google OAuth for mobile and desktop](https://developers.google.com/identity/protocols/oauth2/native-app)
- Confirm the single canonical Render API and PostgreSQL runtime with the owner. Stage and test backward-compatible schema and API changes against a disposable or approved staging dataset. Verify store builds reach the intended HTTPS API, existing users can sign in, shares and owner protections work, and telemetry contains no private trip/credential data. Verify TLS, map quota, backups and restore.

## Release checklist

- [ ] Test the Android APK on a physical device. Sign the release AAB with the approved upload key. Verify required target SDK, Play data safety and permission declarations.
- [ ] Test on an iPhone and sign the iOS archive with reviewed app/extension profiles. Confirm privacy manifests, App Store privacy responses and current Xcode/SDK requirements.
- [ ] Use authorized store accounts. Prepare localized listing text and genuine app screenshots, permission purpose statements, privacy policy and account deletion/support information. Review map attribution and redistribution terms.
- [ ] Assign Android `versionName`/`versionCode` and iOS marketing version/build number. Increase build numbers monotonically, retain identifiers and signing identity, and test upgrade from the previous release. Confirm no remote code update or hosted-site wrapper enters the release build.
- [ ] Verify website, PWA, HTTPS API, PostgreSQL, Google OAuth, app links, location, route performance and sharing against the release configuration. Record app/device/OS details per platform.
- [ ] Decide whether to add crash reporting and analytics, with explicit data minimization and review. Record production monitoring, rate limits, alert owners and rollback steps.
- [ ] Plan a staged rollout after approval. Keep the API compatible with previous store builds. If needed, halt rollout and ship a new fixed build with a higher build number. Back up PostgreSQL before migrations, rehearse restore and retain known-good web artifacts for web rollback.

Phase 0 changed only [architecture](MOBILE_ARCHITECTURE.md), [roadmap](MOBILE_ROADMAP.md), [permissions](NATIVE_PERMISSIONS.md), [testing](MOBILE_TESTING.md), and this deployment plan. No project creation, signing, merge, deployment or publication occurred.
