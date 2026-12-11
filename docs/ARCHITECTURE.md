# System Architecture & Workflows

## 1. High-Level Architecture Diagram (Mermaid)

```mermaid
flowchart TD
    subgraph Clients["Clients (Desktop, Tablet, Mobile >= 360px)"]
        Browser["React 18 + Vite + Tailwind CSS + shadcn/ui"]
        OfflineStorage["IndexedDB (Drafts & Form state)"]
        Browser <--> OfflineStorage
    end

    subgraph CDN["Cloudflare Edge Network"]
        Pages["Cloudflare Pages (SPA Hosting)"]
        Turnstile["Cloudflare Turnstile (Bot Protection)"]
        Worker["Cloudflare Worker (Hono Router)"]
        R2["Cloudflare R2 Bucket (Private, Non-public)"]
    end

    subgraph BackendServices["Backend & Identity"]
        SupaAuth["Supabase Auth (JWT, Session Mgmt)"]
        SupaDB["Supabase PostgreSQL (RLS, Stored Procedures, Append-Only Audit)"]
    end

    subgraph Notifications["External (Free Tier)"]
        ResendBrevo["Resend / Brevo (Email Notifications with on/off flag)"]
    end

    Browser -- "1. Load Assets" --> Pages
    Browser -- "2. Verify Token" --> Turnstile
    Browser -- "3. Auth Direct (JWT)" --> SupaAuth
    Browser -- "4. API Requests (Bearer Token, Idempotency-Key)" --> Worker
    
    Worker -- "5. Validate JWT & Role Gate" --> SupaAuth
    Worker -- "6. Execute DB Triggers & Stored Procs (atomic approval)" --> SupaDB
    Worker -- "7. Stream Validated Uploads (Magic bytes check)" --> R2
    Worker -- "8. Stream Private Downloads (Access Controlled)" --> Browser
    Worker -. "9. Dispatch Transactional Emails" .-> ResendBrevo
```

## 2. External Event Approval Workflow

```mermaid
stateDiagram-v2
    [*] --> Pending: Student Submits Request
    Pending --> PartiallyApproved: Student Counsellor Approves
    Pending --> PartiallyApproved: Laukya Approves
    Pending --> PartiallyApproved: Raju Approves
    
    PartiallyApproved --> PartiallyApproved: 2nd Approver Approves
    PartiallyApproved --> Approved: 3rd Approver Approves (All 3)
    
    Pending --> Rejected: Any Approver Rejects (Required Comment)
    PartiallyApproved --> Rejected: Any Approver Rejects (Required Comment)
    
    Approved --> ProofPending: Event Concluded
    ProofPending --> Completed: Proof Uploaded & Student Counsellor Marks Completed
    Completed --> [*]
    Rejected --> [*]
```

## 3. Medical Leave Approval Workflow (Any-One-Of)

```mermaid
stateDiagram-v2
    [*] --> Pending: Student Submits (1 PDF <= 5MB)
    Pending --> Approved: Student Counsellor Approves
    Pending --> Approved: Raju Approves
    Pending --> Approved: Suresh Approves
    
    Pending --> Rejected: Single Rejection [DEFAULT] (Immediate rejection)
    Approved --> [*]
    Rejected --> [*]
```

## 4. Repository Directory Structure

```text
E:\CIIE_Website/
├── docs/
│   ├── ARCHITECTURE.md
│   ├── README.md
│   └── TECH_STACK.md
├── shared/
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── types.ts
│       └── schemas.ts
├── worker/
│   ├── package.json
│   ├── tsconfig.json
│   ├── wrangler.toml
│   └── src/
│       ├── index.ts
│       ├── config.ts
│       ├── middleware/
│       │   ├── auth.ts
│       │   ├── cors.ts
│       │   ├── rateLimit.ts
│       │   └── securityHeaders.ts
│       ├── routes/
│       │   ├── health.ts
│       │   ├── auth.ts
│       │   ├── requests.ts
│       │   ├── approvals.ts
│       │   ├── documents.ts
│       │   └── admin.ts
│       ├── services/
│       │   ├── db.ts
│       │   ├── r2.ts
│       │   ├── audit.ts
│       │   ├── scanner.ts
│       │   └── notification.ts
│       └── utils/
│           ├── magicBytes.ts
│           └── response.ts
├── frontend/
│   ├── package.json
│   ├── tsconfig.json
│   ├── vite.config.ts
│   ├── tailwind.config.js
│   ├── index.html
│   └── src/
│       ├── main.tsx
│       ├── App.tsx
│       ├── index.css
│       ├── components/
│       │   ├── ui/
│       │   ├── common/
│       │   ├── layout/
│       │   └── timeline/
│       ├── hooks/
│       │   ├── useAuth.ts
│       │   ├── useRequests.ts
│       │   ├── useIndexedDB.ts
│       │   └── useIdleTimeout.ts
│       ├── pages/
│       │   ├── Login.tsx
│       │   ├── ResetPassword.tsx
│       │   ├── ErrorPage.tsx
│       │   ├── student/
│       │   ├── faculty/
│       │   └── admin/
│       └── lib/
│           ├── api.ts
│           ├── supabase.ts
│           └── utils.ts
├── supabase/
│   ├── migrations/
│   │   ├── 20260301000000_schema.sql
│   │   ├── 20260301000001_rls.sql
│   │   └── 20260301000002_functions.sql
│   └── seed/
│       └── seed.sql
├── tests/
│   ├── schemas.test.ts
│   ├── status-engine.test.ts
│   ├── worker-permissions.test.ts
│   └── e2e/
│       └── smoke.spec.ts
├── .github/
│   └── workflows/
│       ├── ci.yml
│       └── backup.yml
├── .env.example
├── package.json
└── README.md
```
