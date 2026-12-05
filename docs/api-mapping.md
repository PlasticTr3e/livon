# LivOn API Mapping

> Generated 2026-12-05 from `src/app/api/**/route.ts`. Base URL: `/api`.
> Auth = JWT from `getAuthUser` (cookie / Bearer). Roles: `WARGA` (resident), `AGENCY` (pengurus), `DEVELOPER`.
> `canManage` = AGENCY or DEVELOPER · `canManageProjects` = DEVELOPER only (see `src/lib/permissions.ts`).

**Legend:** 🌐 public · 🔒 requires login (role noted) · 🔏 verified by Midtrans signature · ⏱ rate-limited
**Used by** = frontend files that reference the path (matched per path, not per HTTP method).

**78 endpoints** (72 handlers + 6 aliases) across 62 route files.

## Contents

- [Auth](#auth)
- [Users / Profile](#users-profile)
- [Admin · Users](#admin-users)
- [Agency (citizens & dashboard)](#agency-citizens-dashboard)
- [Projects](#projects)
- [Votes](#votes)
- [Comments](#comments)
- [Community](#community)
- [News](#news)
- [Notifications](#notifications)
- [Donations](#donations)
- [Finance](#finance)
- [Admin · Billing](#admin-billing)
- [Admin · Finance (aliases)](#admin-finance-aliases)
- [Admin · Transactions (alias)](#admin-transactions-alias)
- [Legacy aliases](#legacy-aliases)
- [Sentiment / AI](#sentiment-ai)
- [Upload](#upload)
- [Health](#health)

## Auth

| Method | Endpoint | Description | Access | Service / Data | Used by (frontend) |
|---|---|---|---|---|---|
| `POST` | `/api/auth/forgot-password` | Request password reset | 🌐 Public ⏱ | `lib/rate-limit`<br>`lib/url-safety`<br>prisma: user, verificationToken | `components/password-reset/ForgotPasswordPageContent` |
| `GET` | `/api/auth/google` | Initiate Google OAuth login | 🌐 Public | — | `components/login/GoogleLoginButton`<br>`components/register/RegisterGoogleButton` |
| `GET` | `/api/auth/google/callback` | Google OAuth Callback | 🌐 Public | prisma: user | — |
| `POST` | `/api/auth/login` | Login user | 🌐 Public ⏱ | `lib/rate-limit`<br>prisma: user | `components/login/LoginPageContent` |
| `POST` | `/api/auth/logout` | Logout user | 🔒 Any logged-in user | — | `lib/auth-client` |
| `POST` | `/api/auth/register` | Register a new user | 🌐 Public ⏱ | `lib/rate-limit`<br>`lib/notifications`<br>`lib/url-safety`<br>prisma: user, verificationToken | `components/register/RegisterPageContent` |
| `POST` | `/api/auth/reset-password` | Reset password | 🌐 Public ⏱ | `lib/rate-limit`<br>prisma: verificationToken, user | `components/password-reset/ResetPasswordPageContent` |
| `GET` | `/api/auth/verify` | Verify user email | 🌐 Public | `lib/url-safety`<br>prisma: verificationToken, user | — |

## Users / Profile

| Method | Endpoint | Description | Access | Service / Data | Used by (frontend) |
|---|---|---|---|---|---|
| `GET` | `/api/users/profile` | Get logged-in user profile | 🔒 Any logged-in user | prisma: user | `context/UserContext`<br>`lib/app-shell/session-profile`<br>`lib/profile/profile-api` |
| `PUT` | `/api/users/profile` | Update profile details | 🔒 Any logged-in user | prisma: user, citizenProfile, agencyProfile | `context/UserContext`<br>`lib/app-shell/session-profile`<br>`lib/profile/profile-api` |

## Admin · Users

| Method | Endpoint | Description | Access | Service / Data | Used by (frontend) |
|---|---|---|---|---|---|
| `GET` | `/api/admin/users` | List users (sensitive fields masked by role) | 🔒 AGENCY / DEVELOPER | `lib/admin-users/admin-users-data` | `components/admin-users/AdminUsersPageContent` |

## Agency (citizens & dashboard)

| Method | Endpoint | Description | Access | Service / Data | Used by (frontend) |
|---|---|---|---|---|---|
| `GET` | `/api/agency/citizens` | Get all citizens (Warga) | 🔒 AGENCY / DEVELOPER | prisma: user | — |
| `GET` | `/api/agency/citizens/[id]` | Get specific citizen details | 🔒 AGENCY / DEVELOPER | prisma: user | — |
| `PUT` | `/api/agency/citizens/[id]` | Update citizen status & profile | 🔒 AGENCY / DEVELOPER | `lib/cache`<br>prisma: user | — |
| `DELETE` | `/api/agency/citizens/[id]` | Delete a citizen account | 🔒 AGENCY / DEVELOPER | `lib/cache`<br>prisma: user | — |
| `PATCH` | `/api/agency/citizens/[id]/verify` | Verify a Citizen's NIK/KK | 🔒 AGENCY / DEVELOPER | `lib/cache`<br>prisma: agencyProfile, citizenProfile | — |
| `GET` | `/api/agency/dashboard` | Get dashboard aggregate metrics | 🔒 AGENCY / DEVELOPER | `lib/cache`<br>prisma: citizenProfile, project, vote, donation | `lib/admin-dashboard/admin-dashboard-api` |

## Projects

| Method | Endpoint | Description | Access | Service / Data | Used by (frontend) |
|---|---|---|---|---|---|
| `GET` | `/api/projects` | Retrieve projects for the map | 🌐 Public | `lib/cache`<br>prisma: project | `components/admin-projects/AdminProjectEditorPageContent`<br>`components/admin-projects/AdminProjectsPageContent`<br>`lib/admin-comments/admin-comments-api`<br>`lib/admin-crowdfunding/admin-crowdfunding-api`<br>`lib/admin-dashboard/admin-dashboard-api`<br>`lib/map/map-api` |
| `POST` | `/api/projects` | Create a new project (Agency only) | 🔒 DEVELOPER only | `lib/cache`<br>`lib/notifications`<br>prisma: project | `components/admin-projects/AdminProjectEditorPageContent`<br>`components/admin-projects/AdminProjectsPageContent`<br>`lib/admin-comments/admin-comments-api`<br>`lib/admin-crowdfunding/admin-crowdfunding-api`<br>`lib/admin-dashboard/admin-dashboard-api`<br>`lib/map/map-api` |
| `GET` | `/api/projects/[id]` | Get project details | 🌐 Public | `lib/cache`<br>prisma: project | `components/admin-projects/AdminProjectEditorPageContent`<br>`components/admin-projects/AdminProjectsPageContent`<br>`components/project-detail/ProjectDetailPageContent`<br>`components/projects/UpdateProjectStatusDialog`<br>`lib/admin-crowdfunding/admin-crowdfunding-api`<br>`lib/admin-dashboard/admin-dashboard-api`<br>`lib/map/map-api` |
| `PATCH` | `/api/projects/[id]` | Update project status and/or documents | 🔒 DEVELOPER only | `lib/cache`<br>prisma: project, projectUpdate | `components/admin-projects/AdminProjectEditorPageContent`<br>`components/admin-projects/AdminProjectsPageContent`<br>`components/project-detail/ProjectDetailPageContent`<br>`components/projects/UpdateProjectStatusDialog`<br>`lib/admin-crowdfunding/admin-crowdfunding-api`<br>`lib/admin-dashboard/admin-dashboard-api`<br>`lib/map/map-api` |
| `DELETE` | `/api/projects/[id]` | Soft delete a project | 🔒 DEVELOPER only | `lib/cache`<br>prisma: project | `components/admin-projects/AdminProjectEditorPageContent`<br>`components/admin-projects/AdminProjectsPageContent`<br>`components/project-detail/ProjectDetailPageContent`<br>`components/projects/UpdateProjectStatusDialog`<br>`lib/admin-crowdfunding/admin-crowdfunding-api`<br>`lib/admin-dashboard/admin-dashboard-api`<br>`lib/map/map-api` |
| `PATCH` | `/api/projects/[id]/status` | Update project status (Agency only) | 🔒 DEVELOPER only | `lib/cache`<br>prisma: project, user, notification | — |
| `POST` | `/api/projects/[id]/updates` | Post a project update log | 🔒 DEVELOPER only | `lib/cache`<br>prisma: project, projectUpdate | — |
| `GET` | `/api/projects/categories` | Get all project categories | 🌐 Public | `lib/cache`<br>prisma: projectCategory | `components/admin-projects/AdminProjectEditorPageContent` |
| `POST` | `/api/projects/categories` | Create a new project category | 🔒 DEVELOPER only | `lib/cache`<br>prisma: projectCategory | `components/admin-projects/AdminProjectEditorPageContent` |
| `GET` | `/api/projects/priority` | Get project priorities and sentiment analytics | 🔒 AGENCY / DEVELOPER | `lib/cache`<br>prisma: project | `lib/admin-dashboard/admin-dashboard-api` |

## Votes

| Method | Endpoint | Description | Access | Service / Data | Used by (frontend) |
|---|---|---|---|---|---|
| `POST` | `/api/votes` | Upvote or Downvote a project | 🔒 WARGA only ⏱ | `lib/cache`<br>`lib/rate-limit`<br>prisma: project, user, vote | — |

## Comments

| Method | Endpoint | Description | Access | Service / Data | Used by (frontend) |
|---|---|---|---|---|---|
| `GET` | `/api/comments` | Get comments for a project or news | 🌐 Public | prisma: comment | `components/project-detail/ProjectDetailPageContent`<br>`lib/map/map-api` |
| `POST` | `/api/comments` | Post a comment | 🔒 Any logged-in user ⏱ | `lib/cache`<br>`lib/rate-limit`<br>`services/sentiment`<br>prisma: comment, notification | `components/project-detail/ProjectDetailPageContent`<br>`lib/map/map-api` |
| `DELETE` | `/api/comments/[id]` | Moderate (soft-delete) a comment | 🔒 AGENCY / DEVELOPER | `lib/cache`<br>prisma: comment | `lib/admin-comments/admin-comments-api` |
| `GET` | `/api/comments/admin` | Get all comments for admin | 🔒 AGENCY / DEVELOPER | prisma: comment | `lib/admin-comments/admin-comments-api` |

## Community

| Method | Endpoint | Description | Access | Service / Data | Used by (frontend) |
|---|---|---|---|---|---|
| `DELETE` | `/api/community/comments/[id]` | Delete a community comment | 🔒 Owner or AGENCY / DEVELOPER | `services/community/community-service` | `lib/community/community-api` |
| `POST` | `/api/community/comments/[id]/like` | Toggle like on a community comment | 🔒 Any logged-in user | `services/community/community-service` | `lib/community/community-api` |
| `GET` | `/api/community/posts` | Get community posts feed | 🔒 Any logged-in user | `services/community/community-service` | `lib/community/community-api` |
| `POST` | `/api/community/posts` | Create a new community post | 🔒 Any logged-in user | `services/community/community-service` | `lib/community/community-api` |
| `GET` | `/api/community/posts/[id]` | Get single community post details | 🔒 Any logged-in user | `services/community/community-service` | `lib/community/community-api` |
| `DELETE` | `/api/community/posts/[id]` | Delete a community post | 🔒 Owner or AGENCY / DEVELOPER | `services/community/community-service` | `lib/community/community-api` |
| `POST` | `/api/community/posts/[id]/comments` | Add a comment or reply to a post | 🔒 Any logged-in user | `services/community/community-service` | `lib/community/community-api` |
| `POST` | `/api/community/posts/[id]/like` | Toggle like on a community post | 🔒 Any logged-in user | `services/community/community-service` | `lib/community/community-api` |

## News

| Method | Endpoint | Description | Access | Service / Data | Used by (frontend) |
|---|---|---|---|---|---|
| `GET` | `/api/news` | Get news feed | 🌐 Public | `lib/cache`<br>prisma: news | `lib/admin-news/admin-news-api` |
| `POST` | `/api/news` | Publish news announcement (Agency only) | 🔒 AGENCY / DEVELOPER | `lib/cache`<br>`lib/notifications`<br>prisma: news | `lib/admin-news/admin-news-api` |
| `GET` | `/api/news/[id]` | Get news details by ID | 🌐 Public | `lib/cache`<br>prisma: news | `lib/admin-news/admin-news-api` |
| `PUT` | `/api/news/[id]` | Update a news article | 🔒 AGENCY / DEVELOPER | `lib/cache`<br>prisma: news | `lib/admin-news/admin-news-api` |
| `DELETE` | `/api/news/[id]` | Delete (soft delete) a news article | 🔒 AGENCY / DEVELOPER | `lib/cache`<br>prisma: news | `lib/admin-news/admin-news-api` |

## Notifications

| Method | Endpoint | Description | Access | Service / Data | Used by (frontend) |
|---|---|---|---|---|---|
| `GET` | `/api/notifications` | Get user notifications | 🔒 Any logged-in user | `services/finance/billing-notifications`<br>prisma: notification | `components/app-shell/AppShell`<br>`lib/admin-shell/admin-notifications`<br>`lib/notifications/notification-api` |
| `PATCH` | `/api/notifications/[id]/read` | Mark notification as read | 🔒 Any logged-in user | prisma: notification | `lib/notifications/notification-api` |

## Donations

| Method | Endpoint | Description | Access | Service / Data | Used by (frontend) |
|---|---|---|---|---|---|
| `GET` | `/api/donations` | List donations (admin) | 🔒 AGENCY / DEVELOPER | prisma: donation | `lib/admin-crowdfunding/admin-crowdfunding-api` |
| `POST` | `/api/donations` | Initiate a donation (Midtrans) | 🔒 WARGA only ⏱ | `lib/rate-limit`<br>prisma: project, user, donation | `lib/admin-crowdfunding/admin-crowdfunding-api` |
| `POST` | `/api/donations/webhook` | Midtrans Webhook Callback | 🔏 Midtrans signature | `lib/cache`<br>prisma: donation, notification | — |

## Finance

| Method | Endpoint | Description | Access | Service / Data | Used by (frontend) |
|---|---|---|---|---|---|
| `GET` | `/api/finance/bills` | Ambil daftar tagihan iuran warga (IPL) | 🔒 Any logged-in user | `services/finance/finance-service` | `lib/finance/finance-api` |
| `POST` | `/api/finance/bills/[id]/pay` | Bayar tagihan iuran bulanan dengan melampirkan bukti transfer (Khusus Warga) | 🔒 Any logged-in user | `services/finance/finance-service` | `lib/finance/finance-api` |
| `PATCH` | `/api/finance/bills/[id]/reject` | Tolak bukti pembayaran tagihan warga (Khusus Admin) | 🔒 AGENCY / DEVELOPER | `services/finance/finance-service` | `lib/finance/finance-api` |
| `PATCH` | `/api/finance/bills/[id]/verify` | Verifikasi pembayaran tagihan iuran warga (Khusus Admin) | 🔒 AGENCY / DEVELOPER | `services/finance/finance-service` | `lib/finance/finance-api` |
| `POST` | `/api/finance/bills/generate` | Terbitkan tagihan iuran bulanan warga secara serentak (Khusus Admin) | 🔒 AGENCY / DEVELOPER | `services/finance/finance-service` | `lib/finance/finance-api` |
| `POST` | `/api/finance/donations` | Catat donasi masuk ke kas donasi perumahan | 🔒 AGENCY / DEVELOPER | `services/finance/finance-service` | `lib/finance/finance-api` |
| `GET` | `/api/finance/hub` | Finance hub data for the signed-in user | 🔒 Any logged-in user | `services/finance/finance-route`<br>`services/finance/finance-hub` | `components/crowdfunding/useFinanceHub` |
| `POST` | `/api/finance/payments` | Create a payment (Midtrans checkout) | 🔒 Any logged-in user | `services/finance/finance-route`<br>`services/finance/payment-service` | `components/payment/CheckoutPageContent` |
| `GET` | `/api/finance/payments/[id]` | Refresh / get status of a payment | 🔒 Any logged-in user | `services/finance/finance-route`<br>`services/finance/payment-service` | `components/payment/CheckoutPageContent` |
| `POST` | `/api/finance/payments/webhook` | Midtrans payment notification callback | 🔏 Midtrans signature | `services/finance/payment-service` | — |
| `GET` | `/api/finance/summary` | Ambil data ringkasan 4 KPI Card keuangan secara realtime | 🔒 Any logged-in user | `services/finance/finance-service` | `lib/finance/finance-api` |
| `GET` | `/api/finance/transactions` | Ambil daftar transaksi keuangan untuk tabel transparansi warga | 🌐 Public | `services/finance/finance-service` | `lib/admin-billing/admin-billing-api`<br>`lib/finance/finance-api` |
| `POST` | `/api/finance/transactions` | Input laporan pengeluaran baru (Khusus Admin) | 🔒 AGENCY / DEVELOPER | `services/finance/finance-service` | `lib/admin-billing/admin-billing-api`<br>`lib/finance/finance-api` |

## Admin · Billing

| Method | Endpoint | Description | Access | Service / Data | Used by (frontend) |
|---|---|---|---|---|---|
| `GET` | `/api/admin/billing/donations` | Donation ledger for the admin billing page | 🔒 AGENCY / DEVELOPER | `services/finance/admin-billing`<br>`services/finance/admin-finance-route` | `lib/admin-billing/admin-billing-api` |
| `GET` | `/api/admin/billing/ipl` | IPL overview per period: metrics, 6-month trend, status per resident | 🔒 AGENCY / DEVELOPER | `services/finance/admin-billing`<br>`services/finance/admin-finance-route` | `lib/admin-billing/admin-billing-api` |
| `POST` | `/api/admin/billing/ipl/bills` | Issue / generate IPL bills for a period | 🔒 AGENCY / DEVELOPER | `services/finance/admin-billing`<br>`services/finance/admin-finance-route` | `lib/admin-billing/admin-billing-api` |
| `GET` | `/api/admin/billing/ipl/payments` | IPL payment history (admin) | 🔒 AGENCY / DEVELOPER | `services/finance/admin-billing`<br>`services/finance/admin-finance-route` | `lib/admin-billing/admin-billing-api` |
| `GET` | `/api/admin/billing/ipl/receipt/[billId]` | Receipt detail for a paid IPL bill | 🔒 AGENCY / DEVELOPER | `services/finance/admin-billing`<br>`services/finance/admin-finance-route` | `lib/admin-billing/admin-billing-api` |
| `GET` | `/api/admin/billing/residents` | Residents list for billing | 🔒 AGENCY / DEVELOPER | `services/finance/admin-billing`<br>`services/finance/admin-finance-route` | `lib/admin-billing/admin-billing-api` |

## Admin · Finance (aliases)

| Method | Endpoint | Alias of | Used by (frontend) |
|---|---|---|---|
| `GET` | `/api/admin/finance/transactions` | `/api/finance/transactions` | — |
| `POST` | `/api/admin/finance/transactions` | `/api/finance/transactions` | — |

## Admin · Transactions (alias)

| Method | Endpoint | Alias of | Used by (frontend) |
|---|---|---|---|
| `POST` | `/api/admin/transactions` | `/api/finance/transactions` | — |

## Legacy aliases

| Method | Endpoint | Alias of | Used by (frontend) |
|---|---|---|---|
| `GET` | `/api/bills` | `/api/finance/bills` | — |
| `GET` | `/api/summary` | `/api/finance/summary` | — |
| `GET` | `/api/transactions` | `/api/finance/transactions` | — |

## Sentiment / AI

| Method | Endpoint | Description | Access | Service / Data | Used by (frontend) |
|---|---|---|---|---|---|
| `POST` | `/api/sentiment` | Classify the sentiment of a text | 🌐 Public ⏱ | `lib/rate-limit`<br>`services/sentiment` | — |

## Upload

| Method | Endpoint | Description | Access | Service / Data | Used by (frontend) |
|---|---|---|---|---|---|
| `POST` | `/api/upload` | Upload a file/image to object storage | 🔒 Any logged-in user ⏱ | `lib/rate-limit`<br>`lib/storage` | `components/admin-projects/AdminProjectEditorPageContent`<br>`components/project-detail/ProjectDetailPageContent`<br>`lib/admin-news/admin-news-upload`<br>`lib/community/community-api` |

## Health

| Method | Endpoint | Description | Access | Service / Data | Used by (frontend) |
|---|---|---|---|---|---|
| `GET` | `/api/health` | Container healthcheck (DB + Redis) | 🌐 Public | `lib/redis` | — |

## Notes

- **Not called from the frontend** (by literal path search; may be used by external clients, Swagger, or tests):
  - `GET /api/agency/citizens/[id]`
  - `PUT /api/agency/citizens/[id]`
  - `DELETE /api/agency/citizens/[id]`
  - `PATCH /api/agency/citizens/[id]/verify`
  - `GET /api/agency/citizens`
  - `PATCH /api/projects/[id]/status`
  - `POST /api/projects/[id]/updates`
  - `POST /api/sentiment`
  - `POST /api/votes`
- **Swagger summary vs. code:** `POST /api/projects`, `PATCH /api/projects/[id]/status` say "Agency only", but the code checks `canManageProjects`, which is **DEVELOPER only**.
- **No `@swagger` docs:** `GET /api/admin/billing/donations`, `POST /api/admin/billing/ipl/bills`, `GET /api/admin/billing/ipl/payments`, `GET /api/admin/billing/ipl/receipt/[billId]`, `GET /api/admin/billing/ipl`, `GET /api/admin/billing/residents`, `GET /api/admin/users`, `GET /api/donations`, `GET /api/finance/hub`, `GET /api/finance/payments/[id]`, `POST /api/finance/payments`, `POST /api/finance/payments/webhook`, `GET /api/health`.
- **Public read of finance data:** `GET /api/finance/transactions` (and its aliases `/api/transactions`, `/api/admin/finance/transactions`) has no auth check.
- Webhooks (`/api/donations/webhook`, `/api/finance/payments/webhook`), `/api/auth/google/callback` and `/api/auth/verify` are hit by Midtrans / Google / email links, not by app code.
