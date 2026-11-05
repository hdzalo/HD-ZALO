# HD ZALO backend

Deploy this folder as a Render Web Service.

## Render settings
- Root Directory: `backend`
- Build Command: `npm install`
- Start Command: `npm start`

Set these environment variables in Render:
- `FIREBASE_SERVICE_ACCOUNT`: the complete JSON contents of a Firebase service-account key for the **hd-zalo** project. Keep it in Render secrets only; never commit it to GitHub or put it in the extension.
- `FIREBASE_PROJECT_ID`: `hd-zalo`
- `OWNER_EMAIL`: `pht.ttlh16@gmail.com`
- `BOOTSTRAP_SECRET`: a long random secret used once to authorize owner setup.

After deploy, check `https://YOUR-RENDER-SERVICE.onrender.com/health`.

## Create the owner Admin
Send one POST request to `/admin/bootstrap` with header `x-bootstrap-secret: YOUR_BOOTSTRAP_SECRET` and JSON body:
```json
{ "email": "pht.ttlh16@gmail.com", "password": "YOUR_NEW_STRONG_PASSWORD" }
```
Use a unique password of at least 12 characters. The endpoint rejects any email other than OWNER_EMAIL and assigns the Firebase custom claims `role=admin` and `owner=true`.

Do not expose the service-account key or bootstrap secret. Do not change Firestore rules to public read/write.

This backend establishes secure owner provisioning. The packaged extension still needs its login/data layer connected to Firebase Authentication and this API before the full Admin/Member workflow is operational.
