// Firebase initialisation + re-exports of the SDK functions used by the app.
import { firebaseConfig } from './firebase-config.js';
import { initializeApp, deleteApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth, connectAuthEmulator, onAuthStateChanged, signInWithEmailAndPassword, signOut,
  createUserWithEmailAndPassword, sendPasswordResetEmail, updatePassword
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getFirestore, connectFirestoreEmulator, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc,
  addDoc, collection, query, where, writeBatch, serverTimestamp, Bytes, orderBy, runTransaction, arrayUnion
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

export const useEmulators = firebaseConfig.projectId.startsWith('demo-');

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

const emuHost = location.hostname || '127.0.0.1';
if (useEmulators) {
  connectAuthEmulator(auth, `http://${emuHost}:9099`, { disableWarnings: true });
  connectFirestoreEmulator(db, emuHost, 8080);
}

// Staff without an email address sign in with their Employee ID. Firebase needs an email-shaped login,
// so the Employee ID is turned into "<id>@<this app's own domain>" (no email is ever sent there).
export const normalizeEmployeeId = id => String(id || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
export const isIdLogin = loginEmail => !!loginEmail && loginEmail.endsWith('@' + loginDomain());
function loginDomain() {
  const d = firebaseConfig.authDomain || '';
  return d.includes('.') ? d : 'staff.local';
}
export function loginEmailFor(emailOrId) {
  const v = String(emailOrId || '').trim();
  return v.includes('@') ? v.toLowerCase() : `${normalizeEmployeeId(v)}@${loginDomain()}`;
}

// Creates a login for a new staff member without signing the admin out
// (uses a temporary secondary Firebase app instance).
export async function createLoginForStaff(email, password) {
  const secondary = initializeApp(firebaseConfig, 'secondary-' + Date.now());
  const secAuth = getAuth(secondary);
  if (useEmulators) connectAuthEmulator(secAuth, `http://${emuHost}:9099`, { disableWarnings: true });
  try {
    const cred = await createUserWithEmailAndPassword(secAuth, email, password);
    await signOut(secAuth);
    return cred.user.uid;
  } finally {
    await deleteApp(secondary);
  }
}

export {
  onAuthStateChanged, signInWithEmailAndPassword, signOut, createUserWithEmailAndPassword,
  sendPasswordResetEmail, updatePassword,
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, addDoc, collection, query, where,
  writeBatch, serverTimestamp, Bytes, orderBy, runTransaction, arrayUnion
};
