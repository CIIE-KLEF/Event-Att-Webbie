export type UserRole = 'student' | 'faculty' | 'admin';

/** Academic designation of a faculty member. */
export type FacultyDesignation =
  | 'professor'
  | 'hod'
  | 'assistant_professor'
  | 'deputy_hod'
  | 'associate_professor';

export const FACULTY_DESIGNATIONS: FacultyDesignation[] = [
  'professor',
  'hod',
  'assistant_professor',
  'deputy_hod',
  'associate_professor'
];

export const DESIGNATION_LABELS: Record<FacultyDesignation, string> = {
  professor: 'Professor',
  hod: 'HOD (Head of Department)',
  assistant_professor: 'Assistant Professor',
  deputy_hod: 'Deputy HOD',
  associate_professor: 'Associate Professor'
};

/** Label for a stored designation: predefined keys get their name, custom text is shown as typed. */
export function designationLabel(value: string | null | undefined): string {
  if (!value) return '';
  return (DESIGNATION_LABELS as Record<string, string>)[value] ?? value;
}

export type UserStatus = 'active' | 'deactivated';

export type RequestStatus =
  | 'Pending'
  | 'Partially Approved'
  | 'Approved'
  | 'Rejected'
  | 'Proof Pending'
  | 'Completed';

export type RequestType = 'event';

export type DecisionType = 'approved' | 'rejected';

export type DocumentCategory = 'event_proof';

/** Built-in system administrator. Never shown in people lists and never editable there. */
export const SYSTEM_ADMIN_ID = 'a0000000-0000-0000-0000-000000000001';

/** Event management and administration permissions. Admins hold every key; faculty get them one by one. */
export const PERMISSION_KEYS = [
  'events.view',
  'events.create',
  'events.edit',
  'events.delete',
  'events.publish',
  'events.archive',
  'events.manage_documents',
  'events.manage_qr',
  'faculty.permissions.manage',
  'admin.accounts.manage',
  'admin.accounts.reset',
  'admin.access.manage',
  'admin.logs.view'
] as const;
export type PermissionKey = (typeof PERMISSION_KEYS)[number];

export const PERMISSION_LABELS: Record<PermissionKey, string> = {
  'events.view': 'View the event management list',
  'events.create': 'Create events and import CSV',
  'events.edit': 'Edit events they created',
  'events.delete': 'Delete events they created',
  'events.publish': 'Publish and unpublish events',
  'events.archive': 'Archive events',
  'events.manage_documents': 'Manage event posters and documents',
  'events.manage_qr': 'Manage event QR codes',
  'faculty.permissions.manage': 'Manage faculty permissions',
  'admin.accounts.manage': 'Manage administrator accounts',
  'admin.accounts.reset': 'Reset passwords and MFA of other accounts',
  'admin.access.manage': 'Change roles and access of other accounts',
  'admin.logs.view': 'View logs and failure reports'
};

/** Only an administrator can grant or revoke these keys. */
export const ADMIN_ONLY_PERMISSIONS: PermissionKey[] = [
  'faculty.permissions.manage',
  'admin.accounts.manage',
  'admin.accounts.reset',
  'admin.access.manage',
  'admin.logs.view'
];

export interface PermissionGroup {
  id: string;
  label: string;
  description: string;
  keys: PermissionKey[];
}

/** Permissions are shown in these groups instead of one long list. */
export const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    id: 'events',
    label: 'Events',
    description: 'Event list, creating, editing, publishing and event files.',
    keys: [
      'events.view',
      'events.create',
      'events.edit',
      'events.delete',
      'events.publish',
      'events.archive',
      'events.manage_documents',
      'events.manage_qr'
    ]
  },
  {
    id: 'accounts',
    label: 'Accounts and access',
    description: 'For a second administrator: reset other accounts and change their access.',
    keys: ['admin.accounts.reset', 'admin.access.manage', 'faculty.permissions.manage', 'admin.accounts.manage']
  },
  {
    id: 'logs',
    label: 'Logs',
    description: 'See the audit log and failure reports such as import errors.',
    keys: ['admin.logs.view']
  }
];

export type EventStatus = 'draft' | 'published' | 'archived';
export type EventMode = 'online' | 'offline' | 'hybrid';

/** An event or opportunity shown on the student Events dashboard. */
export interface PortalEvent {
  id: string;
  title: string;
  slug: string;
  organisation: string;
  category: string;
  short_description: string | null;
  description: string;
  eligibility: string | null;
  location: string | null;
  event_mode: EventMode | null;
  application_deadline: string | null;
  timezone: string | null;
  registration_url: string | null;
  official_website: string | null;
  benefits: string | null;
  important_dates: string | null;
  required_documents: string | null;
  contact_info: string | null;
  qr_code_path: string | null;
  poster_path: string | null;
  status: EventStatus;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  published_at: string | null;
  deleted_at?: string | null;
}

export interface EventDocument {
  id: string;
  event_id: string;
  file_name: string;
  file_path: string;
  file_type: string;
  file_size: number;
  kind: 'poster' | 'attachment' | 'qr';
  uploaded_by: string | null;
  created_at: string;
}

export interface EventAuditLog {
  id: string;
  event_id: string;
  actor_id: string | null;
  actor_name?: string | null;
  action: string;
  previous_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  created_at: string;
}

export interface FacultyPermission {
  id: string;
  faculty_user_id: string;
  permission_key: PermissionKey;
  granted_by: string | null;
  granted_by_name?: string | null;
  granted_at: string;
  revoked_at: string | null;
}

export interface TeamMember {
  name: string;
  id: string;
  phone: string;
  year: string;
}

export interface Profile {
  id: string;
  role: UserRole;
  /** Academic designation. */
  designation?: FacultyDesignation | null;
  /** Legacy column kept for older rows. */
  faculty_designation?: string | null;
  is_counsellor?: boolean;
  status: UserStatus;
  name: string;
  dept: string;
  email?: string | null;
  avatar_url?: string | null;
  display_name?: string | null;
  emp_id?: string | null;
  student_id?: string | null;
  year?: string | null;
  phone?: string | null;
  team_name?: string | null;
  counsellor_id?: string | null;
  counsellor_name?: string | null;
  counsellor_call_sign?: string | null;
  counsellor_designation?: FacultyDesignation | null;
  counsellor_dept?: string | null;
  must_change_password?: boolean;
  mfa_enabled?: boolean;
  /** Worker-only fields. Never sent to the browser. */
  mfa_secret?: string | null;
  mfa_recovery_codes?: string[];
  temp_password_digest?: string | null;
  temp_password_cipher?: string | null;
  temp_password_expires_at?: string | null;
  onboarding_completed_at?: string | null;
  /** Effective event permissions, filled by the Worker. */
  permissions?: PermissionKey[];
  created_at: string;
  updated_at?: string;
}

export interface EventRequest {
  id: string;
  student_id: string;
  student_name?: string;
  student_dept?: string;
  event_name: string;
  start_date: string; // ISO date YYYY-MM-DD
  end_date: string;
  venue: string;
  purpose: string;
  details: string;
  requester_name?: string | null;
  requester_id?: string | null;
  requester_phone?: string | null;
  requester_year?: string | null;
  team_name?: string | null;
  team_leader_name?: string | null;
  team_leader_id?: string | null;
  team_leader_phone?: string | null;
  team_leader_year?: string | null;
  members?: TeamMember[];
  status: RequestStatus;
  version: number;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
  approvals?: Approval[];
  documents?: DocumentRecord[];
}

export interface Approval {
  id: string;
  request_type: RequestType;
  request_id: string;
  approver_id: string;
  approver_name?: string;
  approver_role: FacultyDesignation | null;
  approver_key?: string | null;
  decision: DecisionType;
  /** Internal note. Visible only to the approver who wrote it. */
  comment: string | null;
  /** Note the approver chose to show to the student. */
  public_response?: string | null;
  decided_at: string;
}

export interface ApprovalStep {
  id: string;
  request_type: RequestType;
  step_order: number;
  approver_key: string;
  call_sign: string;
  active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface ResolvedApproverStep extends ApprovalStep {
  facility_id?: string | null;
  faculty_id: string | null;
  faculty_name: string | null;
  faculty_display_name: string | null;
  /** Name students see on the timeline. */
  shown_name: string;
}

export interface DocumentRecord {
  id: string;
  owner_id: string;
  request_type: RequestType;
  category: DocumentCategory;
  request_id: string;
  r2_key: string;
  sha256: string;
  size_bytes: number;
  mime: string;
  original_filename?: string;
  uploaded_at: string;
  deleted_at: string | null;
}

export interface AuditLog {
  id: string;
  actor_id: string;
  actor_name?: string;
  action: string;
  entity: string;
  entity_id: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  ip_hash: string;
  created_at: string;
}

export interface DashboardStats {
  pendingCount: number;
  approvedCount: number;
  rejectedCount: number;
  completedCount: number;
  recentActivity: Array<{
    id: string;
    type: RequestType;
    title: string;
    status: RequestStatus;
    updatedAt: string;
  }>;
}

export interface AssignedStudent {
  id: string;
  name: string;
  email: string | null;
  dept: string;
  student_id: string | null;
  year: string | null;
  phone: string | null;
  team_name: string | null;
  status: UserStatus;
}

export interface PaginationParams {
  limit?: number;
  cursor?: string;
  status?: RequestStatus;
  search?: string;
}
