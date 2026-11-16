# HD ZALO backend

Deploy this folder as a Render Web Service.

## Render settings
- Root Directory: `backend`
- Build Command: `npm install`
- Start Command: `npm start`

Set these environment variables in Render:
- `FIREBASE_SERVICE_ACCOUNT`: complete JSON contents of a Firebase service-account key for the **hd-zalo** project. Keep it in Render secrets only; never commit it to GitHub or put it in the extension.
- `FIREBASE_PROJECT_ID`: `hd-zalo`
- `FIREBASE_WEB_API_KEY`: the public Web API key from Firebase Project settings > General > Your apps. This is the `apiKey` value from `firebase-config.js`; it is not a private service-account key.
- `OWNER_EMAIL`: `pht.ttlh16@gmail.com`
- `BOOTSTRAP_SECRET`: long random secret used to authorize owner setup. Rotate it if it has ever been shared.

## Endpoints
- `GET /health`: service health check.
- `POST /auth/login`: accepts `{ "email": "...", "password": "..." }`; returns a Firebase ID token only when Firebase Authentication succeeds and the user's Firestore profile is active.
- Member/trial login also requires `deviceId` (unique per Chrome profile), `machineId` (Windows ID returned by ZyloZalo Native Messaging Host), and optional `browserName`. A member account binds to one PC and can hold at most five active Chrome-profile sessions.
- `POST /auth/refresh` requires `refreshToken`, `deviceId`, and `machineId` for member/trial sessions. Authenticated member requests must include `X-HD-Device-ID` and `X-HD-Machine-ID` headers.
- `POST /admin/users/:uid/unlink-pc`: owner-only action that clears the PC binding, revokes refresh tokens, and ends all active Chrome sessions for that member. The member must sign in again to bind a new PC.
- Active Chrome sessions not seen for 30 days are treated as stale and released on the next login/session listing.
- `GET /auth/me`: requires `Authorization: Bearer <Firebase ID token>`; returns the verified user profile.
- `POST /admin/bootstrap`: owner provisioning endpoint, protected by `x-bootstrap-secret`. Only `OWNER_EMAIL` is accepted. Once the owner custom claim is set, further bootstrap attempts are rejected; use normal sign-in instead.

Do not expose the service-account key or bootstrap secret. Do not change Firestore rules to public read/write.

The API login and verified-profile endpoints are now available for the next frontend integration step. The packaged Chrome extension's existing Firestore data layer is still not migrated; Admin/Member management and the other workflows must not be considered operational until that migration and testing are complete.
