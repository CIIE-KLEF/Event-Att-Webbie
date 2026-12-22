# Technology Stack & Architecture

## Project
CIIE Student Portal & Events Management System.

A secure web portal for students to submit external event permission requests and discover published events, faculty to review requests, and admins to manage accounts, events and records.

## Selected stack

| Layer | Technology | Purpose |
|---|---|---|
| Frontend | React + Vite | Student, faculty and admin UI |
| Hosting | Cloudflare Pages | Frontend hosting |
| API | Cloudflare Workers | Secure backend endpoints and validation |
| Authentication | Supabase Auth | User login and sessions |
| Database | Supabase PostgreSQL | Profiles, requests, events, permissions, approvals and audit records |
| File storage | Cloudflare R2 | Private PDF and certificate storage |
| Version control | GitHub | Source code and collaboration |

R2 is the primary file store. Do not use Supabase Storage for uploaded documents.

## Architecture

```text
Users -> React/Vite -> Cloudflare Pages
                         |
                         v
                  Cloudflare Workers
                    /          \
                   v            v
             Supabase         Cloudflare R2
             Auth + DB        Private files
```

The frontend authenticates users with Supabase Auth. API requests go through the Worker, which verifies the user and checks role/record permissions. PostgreSQL stores request and event data and document metadata. R2 stores the actual files.

## Database tables

| Table | Purpose |
|---|---|
| `profiles` | User profile, role and account status |
| `event_requests` | External event request details and status |
| `events` | Published and draft event opportunities |
| `event_documents` | Event poster, attachments and QR metadata |
| `faculty_permissions` | Explicit per-faculty event permissions |
| `event_audit_logs` | Event change history |
| `approvals` | Approver, decision, comment and timestamp |
| `documents` | File category, owner/request link and R2 object key |
| `audit_logs` | Important actions and changes |

## Workflows

### External event
All three approvals are required:
1. Student Counsellor
2. Laukya
3. Raju

The request is approved only when all three approve. A rejection makes the request rejected. Pending decisions remain visible. After the event, the student uploads participation proof; an authorized reviewer verifies it and marks the request completed.

### Published events
Students browse published events and open full event details: description, eligibility, benefits, deadline, mode, location, official website and application link, poster, attachments and QR code. New and imported events start as drafts. Event management and publishing need explicit permission keys. Faculty edit or delete only the events they created.

## File handling

- R2 bucket must be private.
- Event files: PDF, PNG, JPG/JPEG and WebP, maximum 5 MB.
- Validate file size and actual content server-side.
- Do not trust the uploaded filename or browser-provided MIME type.
- Store object keys and metadata in the database, not public URLs.
- Authorize every upload and download through the Worker.
- Use short-lived access links or Worker-mediated downloads.
- Published event posters and uploaded QR images are served publicly; drafts and attachments stay private.

## Security

- Roles: Admin, Student, Faculty.
- Students can access only their own requests and documents.
- Faculty can access only assigned or explicitly authorized requests.
- Event management requires explicit permission grants; faculty receive none by default.
- Never expose Supabase service-role keys or R2 secrets in frontend code.
- Enforce permissions server-side; frontend checks alone are insufficient.
- Students must not be able to change approval decisions.
- Record approver identity, decision, timestamp and comments.
- Define retention, deletion and backup policies.
- Obtain institutional approval before storing real student documents.

## Scale assumptions

Planning range: 1,000–3,000 students and more than 10 uploads per student per year.

Illustrative higher-volume scenario:
- 3,000 students
- 15 uploads/student/year
- 3 MB average
- About 135 GB new files/year

Actual storage depends on file sizes, upload frequency and retention. R2 is pay-as-you-go and is not itself a backup.

## Cost approach

- Pages and Workers: start within free allowances; monitor usage.
- R2: pay for stored data and operations beyond the free allowance.
- Supabase Free: suitable for development/testing subject to limits and inactivity behavior.
- Supabase Pro or another reliable database plan should be budgeted for institutional production.
- GitHub Free can be used initially.

Verify current provider prices and quotas before deployment. Taxes, custom domain, backups and usage over free limits may add costs.

## Environments

Maintain separate development, staging and production environments. Use test accounts and synthetic documents outside production. Never use real student documents for development testing.

## Decisions to confirm

1. Student self-registration or admin-created accounts?
2. How long are documents retained?
3. Event certificate file types and size limit?
4. Who verifies event proof and marks requests completed?
5. Institutional privacy, retention and audit requirements?

## Implementation order

1. Initialize GitHub repository and React/Vite.
2. Create Supabase project, Auth and database schema.
3. Implement role-based authorization.
4. Build Worker API.
5. Create private R2 bucket and secure upload/download routes.
6. Implement event request and three-approval workflow.
7. Implement event publishing, CSV import and QR tools.
8. Add proof review and completion.
9. Build faculty and admin dashboards.
10. Test access control, file validation, audit logging and failure cases.
11. Deploy staging, obtain institutional approval, then deploy production.
