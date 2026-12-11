# Vazhikatti native permissions and plugins

Proposed for implementation. Phase 0 added no packages, entitlements or permissions.

## Plugin inventory

| Capability | Native implementation | Browser or PWA behavior |
| --- | --- | --- |
| Platform and bundle | `@capacitor/core`, `@capacitor/cli`, `@capacitor/android`, `@capacitor/ios`. Install matching platform versions in `frontend/`. | Render the same React app through the existing Vite build. |
| Lifecycle, back and links | `@capacitor/app` for foreground/background, Android back, cold launch URL and later link events. Use platform association files/entitlements for verified links. | Browser history, visibility changes and normal HTTPS links. |
| Location | `@capacitor/geolocation` foreground. Normalize current fix, bounded watches, permissions, accuracy and errors. | Existing browser geolocation and Permissions API support where available. |
| Secure tokens | Use an audited and maintained Capacitor 9-compatible credential plugin or a minimal native bridge. Keychain on iOS, Keystore-backed encryption on Android. Evaluate upgrade, backup exclusion, clear-on-logout and device-lock behavior. | Preserve current web login initially and review token storage hardening separately. |
| Connectivity | `@capacitor/network` with backend reachability checks and throttled reconnect. | `online`/`offline` events with the same API health/retry model. |
| Device preferences and offline data | `@capacitor/preferences` for small non-secret settings. Select a Capacitor 9-compatible SQLite bridge for user-scoped trips and a durable outbox after validating migrations, backup and encryption requirements. | Retain web/PWA cache and local storage contracts. |
| Sharing | `@capacitor/share` for outbound share sheets. Android incoming share requires a native intent receiver. iOS inbound support requires a Share Extension design with an optional shared App Group container. | Existing Web Share/clipboard fallback and shared-trip URL flow. |
| Browser and OAuth | Use a provider-compatible external authorization session on iOS and Custom Tabs/system browser on Android through a vetted adapter. Evaluate `@capacitor/browser` where suitable for external links and callback behavior. | Keep Google Identity Services and email authentication in the existing web flow. |
| UI and assets | `@capacitor/keyboard`, `@capacitor/status-bar`, `@capacitor/splash-screen`. Evaluate native edge-to-edge APIs for OS navigation bar/insets. Use a native orientation plugin only if an explicit requirement remains after layout tests. Generate assets from the existing logo, with Android adaptive foreground/background layers and iOS icon/splash resources. | Existing responsive CSS, viewport and PWA manifest icons. |
| Notifications | Reserve interfaces now. Add `@capacitor/push-notifications` and platform registration later if approved. | Preserve current browser/PWA behavior. |

The official App, Geolocation, Network, Preferences, Share, Keyboard, Status Bar, Splash Screen and Push Notifications package metadata checked in Phase 0 lists compatibility with Capacitor Core 9. Third-party secure storage and SQLite integration still need a device proof of concept. [Capacitor plugin APIs](https://capacitorjs.com/docs/apis)

## Android manifest and platform settings

- Use internet connectivity for the HTTPS API and network-state access where the selected Network plugin needs it. Review the merged manifest for permissions contributed by dependencies. Keep cleartext disabled in release, use exact API origins and keep remote pages outside the app WebView.
- Declare `ACCESS_COARSE_LOCATION` and `ACCESS_FINE_LOCATION` for foreground position, following the selected plugin's combined-request requirements. Accept approximate location with lower accuracy. If precise access is declined, keep search and the usable approximate result. Mark location hardware optional if a generated manifest introduces a hardware requirement.
- Route matching HTTPS share/callback paths through verified App Links. Scope the exported receiver and intent filters to supported MIME types and validated actions. Inspect cold/warm `ACTION_SEND`/link handoff behavior, reject unsupported content and clean up staged import after completion or cancellation.
- If push ships later, request `POST_NOTIFICATIONS` on Android 13+ only from a relevant user action. Audit the generated manifest and FCM configuration at that point.

## iOS capability and privacy settings

- Set `NSLocationWhenInUseUsageDescription` with an accurate purpose such as “Vazhikatti uses your location to show where you are and add your current location to a trip.” Include any additional Info.plist keys mandated by the selected plugin with truthful purpose strings, use the when-in-use flow and verify reduced-accuracy behavior. Keep background location modes off.
- Use Associated Domains scoped to the canonical HTTPS host. Register an approved callback scheme only if the chosen OAuth setup requires it. Follow the chosen Google iOS client and external-user-agent guidance. Keep ATS enabled with HTTPS.
- Outgoing share uses the iOS share sheet. Incoming share is a separate extension target with a scope-limited activation predicate. If approved, configure matching App Group entitlements on the app and extension. Store only pending URL payloads in the shared container, support OS-approved handoff when the app next opens and clear completed items. Keep authentication tokens and full trip caches outside the shared container.
- Audit required-reason API declarations in `PrivacyInfo.xcprivacy` for the app and shipped dependencies. Confirm data collection and retention for account data, stored trips and coordinates, location, analytics and crash reports. Review Preferences/UserDefaults reasons and privacy manifests for third-party SDKs.
- For future push, add the Push Notifications entitlement and provision APNs. If FCM is used as transport, configure APNs through Firebase and register tokens against the active account. Separate registration and permission prompting from app launch.

Request location only from its control or a feature that needs the current fix. Stop watches on toggle-off, background, sign-out and teardown. Keep camera, contacts, microphone, broad storage and background GPS outside the current scope. Use the OS photo picker if avatar selection requires it and review the picker behavior and manifest on each platform. [Android location permissions](https://developer.android.com/develop/sensors-and-location/location/permissions) · [Apple location authorization](https://developer.apple.com/documentation/corelocation/requesting-authorization-to-use-location-services) · [Apple privacy manifests](https://developer.apple.com/documentation/bundleresources/privacy-manifest-files)

See [architecture](MOBILE_ARCHITECTURE.md), [roadmap](MOBILE_ROADMAP.md), [tests](MOBILE_TESTING.md), and [deployment](MOBILE_DEPLOYMENT.md).
