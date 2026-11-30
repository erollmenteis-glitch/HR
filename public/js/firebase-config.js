// ===== 1) Paste your Firebase web app config here =====
// Firebase console -> Project settings -> General -> Your apps -> Web app -> SDK setup and configuration.
// While projectId starts with "demo-", the app runs against the local Firebase emulators (for testing).
export const firebaseConfig = {
  apiKey: "demo-key",
  authDomain: "demo-school-hr.firebaseapp.com",
  projectId: "demo-school-hr",
  storageBucket: "",
  messagingSenderId: "",
  appId: ""
};

// ===== 2) Your school's details (shown in the header and on printed forms) =====
export const SCHOOL = {
  name: "My Private School",
  subtitle: "Human Resources System"
};
