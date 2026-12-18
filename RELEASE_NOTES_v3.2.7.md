# AWS CostLens v3.2.7 — Multi-User RBAC, Full Responsive UI & Audit Release

**Audit Reports:** [`docs/AUDIT-2026-12.md`](docs/AUDIT-2026-12.md) · [`CHANGELOG.md`](CHANGELOG.md)  
**Verified Baseline:** **134 / 134** automated tests across **13 suites** · **0** vulnerabilities · **0** ESLint / TypeScript errors · **100% Read-Only AWS Guard**

---

## ✨ New Features & Architectural Upgrades

### 👥 Multi-User Accounts & Server-Enforced RBAC (`shared/roles.ts`, `server/security/userStore.ts`)
- **Individual Dashboard Sign-Ins**: Administrators can add, update roles for, reset passwords for, and delete named accounts under **Settings → Users & roles** (stored as salted **scrypt** hashes in `data/users.json` alongside the `.env` admin account).
- **Server-Enforced Role Policies**: Roles (`Administrator`, `Finance & Accounting`, `DevOps & Cloud Arch`, `Executive Viewer`) are enforced on every backend `/api/*` request via a deny-by-default rule table shared between frontend navigation and Express middleware:
  - **Finance & Accounting**: Can view financial reports and modify department definitions, budgets, rules, and assignments, but cannot access admin user management or AWS key settings.
  - **DevOps & Cloud Arch**: Full visibility into inventory, CloudTrail activity, Waste Hunter, category deep-dives, and read-only Settings telemetry; blocked from modifying AWS credentials or departments.
  - **Executive Viewer**: Read-only access scoped to Overview, Department Bifurcation, Executive Report, Glossary, and Ask CostLens.
- **Live Session Propagation & Self-Service Passwords**: Role edits apply immediately to active sessions; deleting an account or resetting its password invalidates its sessions everywhere; users in `data/users.json` can change their own password from the header menu (`ChangePasswordDialog`) while invalidating other devices.
- **Persistent Hashed Sessions Across Restarts (`server/security/auth.ts`)**: Sessions are stored as **SHA-256** token hashes in `data/sessions.json` and reloaded cleanly on server restart while keeping logged-out tokens invalidated.

### ⚡ Performance, Compression & Dependency Modernization
- **Gzip Response Compression (`compression`)**: Express compresses API JSON, CSV exports, and built static assets while skipping binary PDFs/images.
- **Modernized Dependencies & Split Chunks**: Upgraded **Recharts 2 → 3.11.3** (with named series tooltips on Forecast charts), **ESLint 9 → 10.17**, `typescript-eslint` 8.76, `eslint-plugin-react-hooks` 7.1, and `tailwindcss-animate` (with `prefers-reduced-motion` support). Reworked `vite.config.ts` path-based chunk splitting so `react-vendor` is populated properly and builds emit zero chunk-size warnings.
- **Auto-Reinstall Launchers (`scripts/needs-install.cjs`)**: `start.ps1`, `start.bat`, and `start.sh` check lockfile timestamps against `node_modules/.package-lock.json` and reinstall packages automatically after updates alongside `scripts/needs-build.cjs`.

### 🛠️ Department Rule Editor & Responsive Mobile/Tablet Overhaul
- **Department Rule Manager (`src/pages/DepartmentBifurcationPage.tsx`)**: The department modal now displays each department's existing rules with **Add rule** and **Remove** actions (supporting `name_contains`, `name_prefix`, `tag`, and `resource_id`), scrolling smoothly to the edit form.
- **Mobile, Tablet & Accessibility Overhaul (`docs/AUDIT-2026-12.md`)**:
  - Responsive `<1024px` navigation drawer (with Escape/focus management and body scroll lock) plus sticky scrollable desktop sidebar.
  - Zero horizontal overflow across 275 audited viewport views (`320px` phones through `2560px` monitors + dark mode); scrollable Executive/Activity tables on narrow screens.
  - Bottom-sheet mobile dialogs (`src/utils/useModal.ts`), `viewport-fit=cover` safe-area padding, `16px` touch inputs preventing iOS auto-zoom, ≥32–36px touch targets, ARIA labels, keyboard-sortable columns, visible `:focus-visible` outlines, and skip link.
  - **Zero Dark-Mode Flash (`public/theme-init.js`)**: CSP-compliant external initializer applies dark/light theme before first paint based on saved preference or `prefers-color-scheme`.

---

## 🐛 Bug Fixes

- **Live CloudTrail Activity Lookup Fixed (`server/aws/inventoryService.ts`)**: Replaced invalid single calls requesting `MaxResults=60` (rejected by AWS because CloudTrail caps `MaxResults` at `50`) with `NextToken` pagination in chunks of up to 50 events.
- **Department Edit Data-Loss Fixed (`DepartmentBifurcationPage.tsx`)**: Editing a department's name, budget, or description no longer wipes out its existing `allocationRules`.
- **Blocked Browser Storage Crash Fixed (`src/utils/storage.ts`, `src/api/client.ts`)**: Guarded all `localStorage` reads/writes and added an in-memory auth token fallback so Safari Private Mode and strict privacy browsers never render a blank screen.
- **Phone Keyboard Login Failures (`LoginPage.tsx`, `AccessKeyCard.tsx`, `LinkedAccountsCard.tsx`)**: Added `autocapitalize="none"`, `autocorrect="off"`, and proper `autocomplete` hints so mobile keyboards no longer capitalize `"Admin"`.
- **API Caching & Security Headers (`server/index.ts`)**: Added `Cache-Control: no-store` on all `/api/*` routes, 1-year immutable caching for content-hashed `/assets/*`, and `no-cache` revalidation for `index.html` and `/theme-init.js`.
- **Navigation & Error Resilience (`src/App.tsx`, `ErrorBoundary.tsx`)**: Switched page navigation from `history.replaceState` to `pushState` so browser/mobile Back/Forward works; scoped error boundaries per page with chunk-reload recovery on "Try again"; fixed `#storage` and unknown hash highlight state; deferred initial billing load until month selector initialization so data isn't requested twice; ensured offline logout always clears client session state.
- **HTTP 500 on `%` Route Parameters (`server/routes/api.ts`)**: Removed duplicate `decodeURIComponent` calls in service and category route handlers (`100%25` now returns clean `404`/`400` instead of `500 URIError`).
- **UI & Test Env Fixes**: Fixed stray `"0"` rendering on departments with `$0` budget, honored `?limit=` in demo activity responses, surfaced error alerts on manual refresh and department save failures, and isolated Vitest runs in `vite.config.ts` from developer `.env` credentials.
