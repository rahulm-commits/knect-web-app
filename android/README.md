# Knect Native Android Background Call Wrapper

Because Android restricts WebViews and installed PWAs from running an OS-level `ForegroundService` (`microphone | camera | mediaPlayback`) inside standard Chrome/PWA containers, Knect ships a dedicated Android wrapper in `/android/`.

## Capabilities
- **Android 14–15 Foreground Service (`CallForegroundService.kt`)**: Declares `foregroundServiceType="microphone|camera|mediaPlayback"`, dynamically activates `MICROPHONE` / `CAMERA` service types when granted, holds `PARTIAL_WAKE_LOCK` + low-latency `WifiManager.WifiLock`, sets `AudioManager.MODE_IN_COMMUNICATION`, and runs an ongoing call notification with native chronometer, **Return**, **Mute/Unmute**, and **End call** buttons.
- **Zero-duplication SingleTop Resume (`MainActivity.kt`)**: Tapping the ongoing notification brings back the existing `WebView` without reloading or creating a second call session, and avoids `webView.pauseTimers()` while a call is active.
- **Seamless JS Bridge (`window.KnectAndroidBridge`)**: Synchronizes active call state, mute toggles, battery optimization exemption requests, Android app settings deep-links, and runtime permissions (`RECORD_AUDIO`, `CAMERA`, `POST_NOTIFICATIONS`) with `src/lib/androidBridge.ts` and `src/components/CallPermissionsModal.tsx`.
- **Android Picture-in-Picture**: Automatically enters native PiP when leaving an active video call (`onUserLeaveHint`).

## Configuration & Build
1. Open `/android` in **Android Studio** (AGP 8.7+, JDK 17).
2. Set `knect_server_url` in `app/src/main/res/values/strings.xml` to your deployed Knect HTTPS URL (defaults to `http://10.0.2.2:3000` for Android Emulator testing).
3. Run `./gradlew assembleDebug` (or build & install directly to a physical Android device from Android Studio).
