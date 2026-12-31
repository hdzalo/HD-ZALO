# AutoZaloSMS backend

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
- `GET /auth/me`: requires `Authorization: Bearer <Firebase ID token>`; returns the verified user profile.
- `POST /admin/bootstrap`: owner provisioning endpoint, protected by `x-bootstrap-secret`. Only `OWNER_EMAIL` is accepted. Once the owner custom claim is set, further bootstrap attempts are rejected; use normal sign-in instead.

Do not expose the service-account key or bootstrap secret. Do not change Firestore rules to public read/write.

The API login and verified-profile endpoints are now available for the next frontend integration step. The packaged Chrome extension's existing Firestore data layer is still not migrated; Admin/Member management and the other workflows must not be considered operational until that migration and testing are complete.


- `POST /auth/change-password`: requires `Authorization: Bearer <Firebase ID token>` and accepts `{ "currentPassword": "...", "newPassword": "..." }`. The server re-verifies the current password against Firebase Authentication, updates the password for the UID bound to the verified bearer token, revokes refresh tokens, and deactivates member device sessions. The client must sign in again after success.
