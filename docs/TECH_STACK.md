# Technology Stack & Architecture

## Project
Student Event Permission & Medical Leave Approval System.

A secure web portal for students to submit external event permission and medical leave requests, faculty to review them, and admins to manage accounts and records.

## Selected stack

| Layer | Technology | Purpose |
|---|---|---|
| Frontend | React + Vite | Student, faculty and admin UI |
| Hosting | Cloudflare Pages | Frontend hosting |
| API | Cloudflare Workers | Secure backend endpoints and validation |
| Authentication | Supabase Auth | User login and sessions |
| Database | Supabase PostgreSQL | Profiles, requests, approvals and audit records |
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

The frontend authenticates users with Supabase Auth. API requests go through the Worker, which verifies the user and checks role/record permissions. PostgreSQL stores request data and document metadata. R2 stores the actual files.

## Database tables

| Table | Purpose |
|---|---|
| `profiles` | User profile, role and account status |
| `event_requests` | External event request details and status |
| `medical_requests` | Medical leave details and status |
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

### Medical leave
Any one of these approvers may approve or reject:
- Student Counsellor
- Raju
- Suresh

This is an OR workflow, not a requirement for all three. The institution must confirm whether one rejection immediately rejects the request or whether another eligible approver can still decide.

## File handling

- R2 bucket must be private.
- Medical proof: one PDF, maximum 5 MB.
- Validate file size and actual content server-side.
- Do not trust the uploaded filename or browser-provided MIME type.
- Store object keys and metadata in the database, not public URLs.
- Authorize every upload and download through the Worker.
- Use short-lived access links or Worker-mediated downloads.
- Event certificate file types and maximum size still need confirmation.

## Security

- Roles: Admin, Student, Faculty.
- Students can access only their own requests and documents.
- Faculty can access only assigned or explicitly authorized requests.
- Medical proof access must be restricted to the student and authorized reviewers/admins under institutional policy.
- Never expose Supabase service-role keys or R2 secrets in frontend code.
- Enforce permissions server-side; frontend checks alone are insufficient.
- Students must not be able to change approval decisions.
- Record approver identity, decision, timestamp and comments.
- Define retention, deletion and backup policies.
- Obtain institutional approval before storing real medical documents.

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

Maintain separate development, staging and production environments. Use test accounts and synthetic documents outside production. Never use real medical documents for development testing.

## Decisions to confirm

1. Student self-registration or admin-created accounts?
2. Does one medical rejection immediately reject the request?
3. Which admin roles, if any, may view medical PDFs?
4. How long are documents retained?
5. Event certificate file types and size limit?
6. Who verifies event proof and marks requests completed?
7. Institutional privacy, retention and audit requirements?

## Implementation order

1. Initialize GitHub repository and React/Vite.
2. Create Supabase project, Auth and database schema.
3. Implement role-based authorization.
4. Build Worker API.
5. Create private R2 bucket and secure upload/download routes.
6. Implement event request and three-approval workflow.
7. Implement medical request and one-of-three approval workflow.
8. Add proof review and completion.
9. Build faculty and admin dashboards.
10. Test access control, file validation, audit logging and failure cases.
11. Deploy staging, obtain institutional approval, then deploy production.
