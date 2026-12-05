"use client";

import { getApps, initializeApp, type FirebaseApp } from "firebase/app";
import {
  connectAuthEmulator,
  getAuth,
  onAuthStateChanged,
  signInAnonymously,
  type Auth,
  type User,
} from "firebase/auth";
// Firestore lives in ./firebase-db and Storage is imported on demand (getClientStorage),
// so pages that only need anonymous auth don't ship those SDKs.

let clientApp: FirebaseApp | null = null;
let emulatorsConnected = false;
let signInPromise: Promise<User> | null = null;

function getFirebaseConfig() {
  const emulatorsEnabled = process.env.NEXT_PUBLIC_USE_EMULATORS === "true";
  const projectId =
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "lastmile-pune-f5ie0";
  return {
    apiKey:
      process.env.NEXT_PUBLIC_FIREBASE_API_KEY ||
      (emulatorsEnabled ? "demo-emulator-api-key" : ""),
    authDomain:
      process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ||
      `${projectId}.firebaseapp.com`,
    projectId,
    storageBucket:
      process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET ||
      `${projectId}.firebasestorage.app`,
    appId:
      process.env.NEXT_PUBLIC_FIREBASE_APP_ID ||
      (emulatorsEnabled ? "1:000000000000:web:demo" : ""),
  };
}

export function isFirebaseClientConfigured(): boolean {
  const cfg = getFirebaseConfig();
  return Boolean(cfg.apiKey && cfg.projectId);
}

export function getClientApp(): FirebaseApp {
  if (clientApp) return clientApp;
  const existing = getApps();
  if (existing.length > 0) {
    clientApp = existing[0]!;
  } else {
    clientApp = initializeApp(getFirebaseConfig());
  }

  if (
    !emulatorsConnected &&
    typeof window !== "undefined" &&
    process.env.NEXT_PUBLIC_USE_EMULATORS === "true"
  ) {
    emulatorsConnected = true;
    try {
      connectAuthEmulator(getAuth(clientApp), "http://127.0.0.1:9099", {
        disableWarnings: true,
      });
    } catch {
      // Already connected
    }
  }

  return clientApp;
}

export function getClientAuth(): Auth {
  return getAuth(getClientApp());
}

export function emulatorsEnabled(): boolean {
  return typeof window !== "undefined" && process.env.NEXT_PUBLIC_USE_EMULATORS === "true";
}

/** Firebase Storage, loaded only when a photo is uploaded. */
export async function getClientStorage() {
  const { getStorage, connectStorageEmulator } = await import("firebase/storage");
  const storage = getStorage(getClientApp());
  if (emulatorsEnabled()) {
    try {
      connectStorageEmulator(storage, "127.0.0.1", 9199);
    } catch {
      // Already connected
    }
  }
  return storage;
}

export async function ensureSignedIn(): Promise<User> {
  if (!isFirebaseClientConfigured()) {
    throw new Error("Firebase client configuration is missing (NEXT_PUBLIC_FIREBASE_API_KEY).");
  }
  const auth = getClientAuth();
  if (auth.currentUser) return auth.currentUser;
  if (signInPromise) return signInPromise;

  signInPromise = (async () => {
    try {
      const existing = await new Promise<User | null>((resolve) => {
        const unsub = onAuthStateChanged(
          auth,
          (u) => {
            unsub();
            resolve(u);
          },
          () => {
            unsub();
            resolve(null);
          }
        );
      });
      if (existing) return existing;
      const cred = await signInAnonymously(auth);
      return cred.user;
    } finally {
      signInPromise = null;
    }
  })();

  return signInPromise;
}

export async function getAuthHeaders(
  forceRefresh = false
): Promise<Record<string, string>> {
  try {
    const user = await ensureSignedIn();
    const token = await user.getIdToken(forceRefresh);
    return { Authorization: `Bearer ${token}` };
  } catch {
    return {};
  }
}

export async function hasOperatorClaim(forceRefresh = false): Promise<boolean> {
  try {
    const user = await ensureSignedIn();
    const res = await user.getIdTokenResult(forceRefresh);
    return res.claims.operator === true;
  } catch {
    return false;
  }
}

/**
 * Operator access without a passcode (demo mode). Returns true once the user has
 * the operator claim; false when the server requires a passcode (OPS_PASSCODE set),
 * in which case the page falls back to its passcode form.
 */
export async function ensureOperator(): Promise<boolean> {
  if (await hasOperatorClaim()) return true;
  try {
    const res = await authedFetch("/api/ops/login", { method: "POST", body: "{}" });
    if (!res.ok) return false;
    return await hasOperatorClaim(true);
  } catch {
    return false;
  }
}

export async function authedFetch(
  url: string,
  init: RequestInit = {}
): Promise<Response> {
  const authHeaders = await getAuthHeaders();
  const headers = new Headers(init.headers || {});
  for (const [k, v] of Object.entries(authHeaders)) {
    headers.set(k, v);
  }
  if (typeof init.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return fetch(url, { ...init, headers });
}
