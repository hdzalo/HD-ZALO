import express from "express";
import { applicationDefault, cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

const app = express();
app.use(express.json({ limit: "32kb" }));

function initFirebase() {
  if (getApps().length) return;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (raw) {
    const serviceAccount = JSON.parse(raw);
    initializeApp({ credential: cert(serviceAccount), projectId: serviceAccount.project_id });
  } else {
    initializeApp({ credential: applicationDefault(), projectId: process.env.FIREBASE_PROJECT_ID || "hd-zalo" });
  }
}

function requireBootstrapSecret(req, res, next) {
  const expected = process.env.BOOTSTRAP_SECRET;
  if (!expected || req.get("x-bootstrap-secret") !== expected) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  next();
}

app.get("/health", (_req, res) => res.json({ ok: true, service: "HD ZALO API" }));

// One-time owner bootstrap. Only OWNER_EMAIL can be provisioned as the first admin.
app.post("/admin/bootstrap", requireBootstrapSecret, async (req, res) => {
  try {
    initFirebase();
    const ownerEmail = (process.env.OWNER_EMAIL || "").trim().toLowerCase();
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    if (!ownerEmail || email !== ownerEmail) return res.status(403).json({ error: "Email is not the configured owner." });
    if (password.length < 12) return res.status(400).json({ error: "Password must contain at least 12 characters." });

    const auth = getAuth();
    let user;
    try {
      user = await auth.getUserByEmail(ownerEmail);
      user = await auth.updateUser(user.uid, { password, emailVerified: true, disabled: false });
    } catch (error) {
      if (error.code !== "auth/user-not-found") throw error;
      user = await auth.createUser({ email: ownerEmail, password, emailVerified: true, disabled: false });
    }

    await auth.setCustomUserClaims(user.uid, { role: "admin", owner: true });
    await getFirestore().collection("users").doc(user.uid).set({
      uid: user.uid,
      email: ownerEmail,
      role: "admin",
      status: "active",
      owner: true,
      online: false,
      createdAt: FieldValue.serverTimestamp()
    }, { merge: true });

    return res.json({ ok: true, uid: user.uid, email: ownerEmail, role: "admin" });
  } catch (error) {
    console.error("Admin bootstrap failed:", error);
    return res.status(500).json({ error: "Admin bootstrap failed. Check server configuration." });
  }
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`HD ZALO API listening on ${port}`));
