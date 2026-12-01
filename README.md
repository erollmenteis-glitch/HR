# School HR System – Documents, KPI & Yearly Evaluation

An online HR system for a private school, built on **Firebase** (Authentication + Cloud Firestore + Hosting).
No build step: plain HTML/CSS/JavaScript in `public/`.

## Live system

- Website: **https://school-hr-eis2026.web.app** (also https://school-hr-eis2026.firebaseapp.com)
- Firebase project: `school-hr-eis2026` (Firestore in `asia-southeast1`, free Spark plan)
- Redeploy after changes: `firebase deploy --only hosting` (website) or `firebase deploy --only firestore` (rules)

## User manual

Bilingual user manual (English / ខ្មែរ / both side by side) with screenshots: **/manual/** on the website, linked from the menu (❓ User Manual) and the sign-in page. Printable; PDF versions: `public/manual/HR-System-User-Manual-English.pdf` and `-Khmer.pdf`.

## Language

Every screen has a **ខ្មែរ / EN** button (top bar and sign-in page). Translations live in `public/js/i18n-km.js` – edit the Khmer text there to improve wording. Data people type (names, comments) is not translated.

## Features

| Module | What it does |
|---|---|
| **Staff** | HR adds staff and creates their logins, sets nationality, position (pick list or free text), department, staff type (teacher / support / management), system role and who evaluates them. **Bulk import from Excel**: download the template, fill it in, upload – preview with error checks, then new logins are created (with a downloadable login list) and existing staff (same email) are updated. Export the staff list to Excel. |
| **Departments** | HR keeps the department list (name, code, head of department, staff count). The staff form uses it as a drop-down; Excel import adds new department names automatically; renaming a department updates all its staff. |
| **System Roles** | Tick what each role can do (10 permissions, enforced by the security rules) and create your own roles, e.g. Principal, HR Officer, Accountant. HR Admin always has every permission. Change a person's role from the same page. |
| **Generate forms by department** | HR generates yearly forms for the whole school or one department (and staff type). Evaluator: each person's own evaluator, or the head of department. A **Head of Department** (role + set as head on the Departments page) can generate forms for their own department, see their department's forms, change evaluators and approve monthly KPI reports. |
| **Monthly KPI** | Per KPI (template): **Report monthly** on/off and an optional **monthly target**. HR / heads can **edit the KPIs of one staff member** on their draft form.  Staff report each KPI every month (due on a set day of the next month); the evaluator / head approves or returns it. A 12-month overview shows who is up to date. The yearly form shows the year total from the months (average, total or latest – chosen per KPI in the template) and staff can copy it into "Actual result" with one click. **Excel:** export monthly results (all staff, a department, or your own) – the file doubles as a fill-in template – and HR / heads import it back (saved as Approved or Submitted, with a preview and error check). |
| **Notifications 🔔** | Automatic alerts: self-assessment due / overdue, forms to review, result to acknowledge, monthly KPI due / returned / to approve (reminder window set in Evaluation Setup). HR and heads can send reminders to groups (not submitted, not reviewed, not acknowledged, missing monthly report) inside the system, or open them in their email program. |
| **Sign in without email** | Email is optional when adding staff (form or Excel). Staff without email sign in with their **Employee ID** and password. They can change the password in My Profile; a forgotten password cannot be reset by email (see below). |
| **School Settings** | School name, subtitle, **logo**, address / phone / email / website, main colour, a header note and footer for printed documents, and the signature lines on evaluation forms. Shown on the sign-in page, the top bar and every printed form and report. |
| **Branches** | Campuses / branches (name, code, address, phone, manager, staff count). Staff get a Branch (form or Excel); filter by branch on Staff, Generate forms, Monthly KPI and Reports. |
| **Custom reports** | Choose the title, columns, filters (branch, department, staff type, status, grade), grouping and sort order; export to Excel / CSV or print on the school letterhead. Choices are remembered per computer. |
| **Competency criteria** | Editor in Evaluation Setup: section, criterion, description, and who it applies to (all staff / teachers / support staff / management); reorder with ↑ ↓. Each person is rated on the criteria for all staff plus their staff type. Suggested criteria for support staff and management included. |
| **HR Documents** | Upload contracts, teaching licenses, certificates, ID, medical checks, etc. per staff member, plus school‑wide documents (handbook, policies, HR forms). Expiry dates with "expiring soon" warnings. Files up to 10 MB are stored inside Firestore, so it works on the **free Spark plan**. **View** in the system (no download needed): PDF (rendered with PDF.js, works on phones), images, Excel / CSV (all sheets), Word .docx and text; ◀ ▶ to move between documents, zoom, print, open in new tab. Other types: download. |
| **Evaluation Setup** | Per academic year: KPI vs competency weighting (default 60/40), deadlines, competency criteria, and KPI templates per staff type (weights, targets, units, "higher/lower is better"). Sensible school defaults are created automatically. |
| **KPI & Yearly Evaluation** | HR generates a form for every staff member. Workflow: **Self‑assessment → Evaluator review → Employee acknowledgement**. KPI scores are suggested from actual vs target. Live score and grade (A–E). Printable / Save as PDF with signature lines. |
| **Dashboard & Reports** | Progress by status, average score, grade distribution, results by department, documents expiring in 60 days, CSV export (opens in Excel). |

### Roles
- **HR Admin** – everything (staff, documents, setup, generate forms, reports, reassign/reopen forms).
- **Evaluator** (principal, head of department) – views staff list, reviews forms assigned to them.
- **Staff** – own profile, own documents + school documents, own evaluation.

Access is enforced server‑side by `firestore.rules` (e.g. staff cannot see others' data, edit evaluator scores, or change their own role).

### Scoring
- KPI % = Σ(weight × score/5) ÷ Σ weight
- Competency % = average rating ÷ 5
- Total = KPI% × KPI weight + Competency% × competency weight
- Grade: A ≥ 90 Excellent · B ≥ 80 Very good · C ≥ 70 Good · D ≥ 60 Fair · E Needs improvement

## Put it online (one‑time setup)

1. **Create a Firebase project** at <https://console.firebase.google.com> (the free Spark plan is enough).
2. **Authentication** → Get started → enable **Email/Password**.
3. **Firestore Database** → Create database (production mode, choose a region near your school, e.g. `asia-southeast1`).
4. **Project settings → General → Your apps → Add app → Web (</>)**. Copy the `firebaseConfig` object into
   `public/js/firebase-config.js`, and set your school name in `SCHOOL`.
5. Install the Firebase CLI and deploy:
   ```bash
   npm install -g firebase-tools
   firebase login
   firebase use --add          # pick your project
   firebase deploy --only firestore,hosting
   ```
6. Open `https://<your-project-id>.web.app`. The first screen is **First‑time setup**: create the HR admin account
   (only possible once). Default KPI templates and competencies for the current year are created automatically.

## Yearly workflow
1. HR: **Staff** → add every staff member and assign their evaluator – one by one, or **⬇ Excel template → fill in → ⬆ Import Excel**.
2. HR: **Evaluation Setup** → check weights, deadlines, competencies and KPI templates for the year.
3. HR: **KPI & Evaluations → Generate forms for staff**.
4. Staff: sign in → fill in actual KPI results and self‑ratings → **Submit self‑assessment**.
5. Evaluator: rate each KPI and competency, write strengths / improvements / goals → **Complete evaluation**.
6. Staff: read the result → **Acknowledge**. Print/PDF for the personnel file.
7. HR: **Reports** → export CSV.

> Tip: assign an evaluator (e.g. the school director) to HR admins too – nobody can review their own form.

## Local testing with emulators
With `projectId` starting with `demo-` (the default in `firebase-config.js`), the app talks to local emulators:
```bash
firebase emulators:start --project demo-school-hr --only auth,firestore,hosting
```
Open <http://127.0.0.1:5000>. Emulator UI: <http://127.0.0.1:4000>.

## Project structure
```
firebase.json            Hosting + Firestore + emulator config
firestore.rules          Security rules (roles & workflow)
public/index.html
public/css/styles.css
public/js/firebase-config.js   <- your Firebase config & school name
public/js/app.js               login, first-time setup, layout, routing
public/js/views/               dashboard, staff, documents, setup, evaluations, evaluation-form, reports, profile
public/js/views/staff-import.js  Excel template / import / export (uses public/vendor/xlsx – SheetJS, Apache-2.0)
public/js/views/doc-viewer.js    document viewer (public/vendor/pdfjs – PDF.js, Apache-2.0; public/vendor/mammoth – mammoth.js, BSD-2)
public/js/scoring.js           rating scale, KPI suggestion, score & grade
public/js/defaults.js          default competencies, KPI templates, document categories
```

## Data model (Firestore)
- `settings/school` – school profile, logo (small data URL), report header/footer, signatures, colour
- `branches/{id}` – name, code, address, phone, managerUid
- `roles/{id}` – name, description, permissions {viewStaff, manageStaff, manageDepartments, manageRoles, reviewAssigned, evaluationSetup, manageEvaluations, viewReports, viewAllDocuments, manageDocuments}
- `departments/{id}` – name, code, headUid, description
- `users/{uid}` – name, email, role, staffType, position, department, employeeId, evaluatorUid, startDate, active
- `cycles/{year}` – kpiWeight, competencyWeight, competencies[], deadlines
- `kpiTemplates/{id}` – year, name, staffType, indicators[]
- `evaluations/{year_uid}` – copy of KPIs/competencies, `self`, `review`, `scores`, `status`, timestamps
- `monthlyKpis/{year_uid_period}` – monthly KPI actuals, status (draft / submitted / approved / returned), reviewer comment
- `notifications/{id}` – reminders sent to a person (uid, title, body, link, read)
- `documents/{id}` + `documents/{id}/chunks/{n}` – metadata + file bytes
- `meta/bootstrap` – marks that the first admin was created

### Staff without email
Staff who sign in with an Employee ID have a login such as `d-001@<project>.firebaseapp.com` behind the scenes (no email is ever sent there).
If they forget their password it cannot be reset by email, and a web page cannot reset another person's password.
For now, ask staff to change the temporary password in **My Profile** to one they will remember.
A "HR sets a new password" button needs a small server function (Firebase Cloud Functions, paid Blaze plan).
