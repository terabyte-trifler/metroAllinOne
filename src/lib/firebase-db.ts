"use client";

import { connectFirestoreEmulator, getFirestore, type Firestore } from "firebase/firestore";
import { getClientApp, emulatorsEnabled } from "./firebase-client";

let connected = false;

/** Firestore for live listeners (Station Control, Safety, rider pool status). */
export function getClientDb(): Firestore {
  const db = getFirestore(getClientApp());
  if (!connected && emulatorsEnabled()) {
    connected = true;
    try {
      connectFirestoreEmulator(db, "127.0.0.1", 8080);
    } catch {
      // Already connected
    }
  }
  return db;
}
