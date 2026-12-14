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

export type RequestType = 'event' | 'medical';

export type DecisionType = 'approved' | 'rejected';

export type DocumentCategory = 'medical_proof' | 'event_proof';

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

export interface MedicalRequest {
  id: string;
  student_id: string;
  student_name?: string;
  student_dept?: string;
  leave_start: string; // ISO date YYYY-MM-DD
  leave_end: string;
  reason: string;
  patient_name?: string | null;
  patient_id?: string | null;
  patient_phone?: string | null;
  patient_year?: string | null;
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
