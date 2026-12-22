# CIIE Student Portal & Events Management System

A web portal for students to request permission to attend external events and discover published events, faculty to review requests, and admins to manage accounts, events and records.

## Goals

- Replace manual permission processing.
- Let students submit requests, track progress and browse published events.
- Give authorized faculty a clear approval dashboard.
- Provide admins with account, event and request oversight.
- Store documents privately and securely.
- Keep the website responsive, simple and uncluttered.

## Roles

| Role | Capabilities |
|---|---|
| Student | Submit requests, upload documents, view own status and history, browse published events |
| Faculty | Review assigned requests, approve/reject and comment, use granted event tools |
| Admin | Create/manage accounts, oversee requests, events and records |

Admin creates faculty accounts. Student account creation (self-registration or admin-created) is still undecided.

## Main features

### Student dashboard
- Overview of submitted requests.
- Pending, approved, rejected and completed counts.
- Events available to students.
- Recent event requests.

### External event permission
Students submit a request before attending. Collect:
- Event name
- Event date or date range
- Venue/location
- Purpose and event details
- Any additional institution-required information

**All three approvals are required:**
1. Student Counsellor
2. Laukya
3. Raju

The request is approved only after all three approve. If any approver rejects, the request becomes rejected. Pending decisions remain visible. After the event, the student uploads a certificate or participation proof. An authorized reviewer verifies the proof and marks the request completed.

### Published events
- Students browse published events and open full details.
- Details include description, eligibility, benefits, deadline, mode, location, official links, poster, attachments and QR code.
- New, imported and extracted events start as drafts.
- Publishing and event management need explicit permissions.

### Request history
Students can review their own requests, submission dates, statuses, approval decisions and permitted comments/documents.

### Faculty dashboard
- View assigned requests.
- Review request details and authorized documents.
- Approve or reject.
- Add comments.
- Track pending and completed reviews.
- Use event tools only when granted permissions.

### Admin dashboard
- Create and manage faculty accounts.
- Monitor requests and system activity.
- Manage user roles and account status.
- Manage events and faculty permissions.
- Export records where authorized.

## Suggested statuses

- `Pending`
- `Partially Approved`
- `Approved`
- `Rejected`
- `Proof Pending`
- `Completed`

Show individual approver decisions so users can see exactly what is pending.

## Technology stack

| Area | Technology |
|---|---|
| Frontend | React + Vite |
| Hosting | Cloudflare Pages |
| Backend/API | Cloudflare Workers |
| Authentication | Supabase Auth |
| Database | Supabase PostgreSQL |
| File storage | Cloudflare R2 private bucket |
| Version control | GitHub |

Uploaded files are stored in R2. PostgreSQL stores metadata and R2 object keys. See [`TECH_STACK.md`](./TECH_STACK.md) for architecture, security and implementation details.

## Requirements

### Functional
- Separate login and permissions for Admin, Student and Faculty.
- Admin can create faculty accounts.
- Students can submit external event requests.
- Event requests require Student Counsellor, Laukya and Raju to approve.
- Event permission is granted only after all three approve.
- Students can upload post-event participation proof.
- Students can browse published events and view details.
- Students can view request status and history.
- Faculty can review and decide assigned requests.
- Admin can oversee users, requests and records.
- Approval/rejection history is recorded.

### Non-functional
- Responsive on desktop, tablet and mobile.
- Simple, accessible interface.
- Secure authentication and server-side authorization.
- Private document storage and server-side file validation.
- Reliable request history and audit trail.
- Plan for approximately 1,000–3,000 students.
- Monitor storage, database and API usage.
- Establish backup and retention policies.

## Storage planning assumption

Illustrative scenario: 3,000 students × 15 uploads/student/year × 3 MB average = approximately **135 GB of new uploads per year**. This is an estimate, not a fixed requirement. Actual usage depends on file size, upload frequency and retention.

## Proposed repository layout

```text
student-event-permission-system/
├── frontend/
│   └── src/
│       ├── components/
│       ├── pages/
│       ├── layouts/
│       ├── hooks/
│       ├── services/
│       └── styles/
├── worker/
│   └── src/
│       ├── routes/
│       ├── middleware/
│       ├── services/
│       └── index.ts
├── supabase/
│   ├── migrations/
│   └── seed/
├── docs/
│   ├── README.md
│   └── TECH_STACK.md
└── .gitignore
```

This is a proposed structure and can be adjusted during implementation.

## Local development prerequisites

- Node.js (supported LTS release)
- npm
- Git
- Supabase project
- Cloudflare account for Pages, Workers and R2

Exact package versions and setup commands should be recorded when the repository is initialized.

## Secrets and configuration

Use environment variables and provider secret management. Keep `.env` files, service-role keys, R2 credentials and real student documents out of Git. Commit only a `.env.example` with placeholder variable names.

## Development roadmap

1. Confirm the remaining policy decisions.
2. Create repository and initialize React/Vite.
3. Set up Supabase Auth and PostgreSQL schema.
4. Implement roles and authorization.
5. Build Worker API and private R2 integration.
6. Build student event request flow.
7. Implement the three-approver event workflow.
8. Add document review and event completion.
9. Build faculty and admin dashboards.
10. Test permissions, uploads, audit logs and edge cases.
11. Deploy staging and obtain institutional approval.
12. Deploy production and monitor usage.

## Decisions still required

- Student accounts: self-registration or admin-created?
- Document retention: permanent or auto-archive/delete after a set period?
- Event proof: allowed file types and maximum size?
- Who verifies event certificates and marks requests completed?
- What institutional privacy, retention and audit rules apply?

## Project status

**Planning / architecture stage.** This documentation describes the agreed workflow and proposed stack; it does not claim the application has been implemented or deployed.
