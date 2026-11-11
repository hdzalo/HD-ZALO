# HD-ZALO Desktop 2.0

Windows installer build for the current Electron multi-account foundation.

- Up to five named Zalo profiles.
- One persistent Chromium session partition per profile.
- Switch button reuses each profile window and keeps its login session isolated.

**Important:** This milestone is not feature-parity with the Chrome extension. The original extension's license/login, phone search/status, messaging/image sending, automation queue and activity log have not yet been ported. Do not use this installer as a replacement for the extension.

To build locally: `npm install`, then `npm run dist`.
