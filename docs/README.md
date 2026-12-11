# Student Event Permission & Medical Leave Approval System

A web portal for students to request permission to attend external events or apply for medical leave. Faculty review requests according to the defined approval workflow, while admins manage faculty accounts and oversee records.

## Goals

- Replace manual permission and leave processing.
- Let students submit requests and track progress.
- Give authorized faculty a clear approval dashboard.
- Provide admins with account and request oversight.
- Store documents privately and securely.
- Keep the website responsive, simple and uncluttered.

## Roles

| Role | Capabilities |
|---|---|
| Student | Submit requests, upload documents, view own status and history |
| Faculty | Review assigned requests, approve/reject and comment |
| Admin | Create/manage faculty accounts, oversee requests and records |

Admin creates faculty accounts. Student account creation (self-registration or admin-created) is still undecided.

## Main features

### Student dashboard
- Overview of submitted requests.
- Pending, approved, rejected and completed counts.
- Recent activity.
- Actions to create event or medical requests.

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

### Medical leave
Collect:
- Leave start date
- Leave end date
- Reason
- Medical proof as one PDF

**File limit:** one PDF, maximum 5 MB.

**Any one** of these approvers may decide:
- Student Counsellor
- Raju
- Suresh

This is an OR workflow; all three approvals are not required. The institution must confirm whether one rejection immediately rejects the request or another eligible approver may still review it.

Medical documents are sensitive. Access must be restricted to the student and authorized reviewers/admins according to institutional policy.

### Request history
Students can review their own requests, submission dates, statuses, approval decisions and permitted comments/documents.

### Faculty dashboard
- View assigned requests.
- Review request details and authorized documents.
- Approve or reject.
- Add comments.
- Track pending and completed reviews.

### Admin dashboard
- Create and manage faculty accounts.
- Monitor requests and system activity.
- Manage user roles and account status.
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
- Students can submit medical leave requests with one PDF up to 5 MB.
- Medical leave can be decided by Student Counsellor, Raju or Suresh (any one).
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
8. Build medical leave and one-of-three approval workflow.
9. Add document review and event completion.
10. Build faculty and admin dashboards.
11. Test permissions, uploads, audit logs and edge cases.
12. Deploy staging and obtain institutional approval.
13. Deploy production and monitor usage.

## Decisions still required

- Student accounts: self-registration or admin-created?
- Medical rejection: does one rejection immediately reject, or can another eligible approver decide?
- Which admin roles may view medical PDFs?
- Document retention: permanent or auto-archive/delete after a set period?
- Event proof: allowed file types and maximum size?
- Who verifies event certificates and marks requests completed?
- What institutional privacy, retention and audit rules apply?

## Project status

**Planning / architecture stage.** This documentation describes the agreed workflow and proposed stack; it does not claim the application has been implemented or deployed.
