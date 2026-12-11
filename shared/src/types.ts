export type UserRole = 'student' | 'faculty' | 'admin';

export type FacultyDesignation = 'student_counsellor' | 'laukya' | 'raju' | 'suresh' | 'general_faculty';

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
  faculty_designation?: FacultyDesignation | null;
  status: UserStatus;
  name: string;
  dept: string;
  email?: string | null;
  display_name?: string | null;
  student_id?: string | null;
  year?: string | null;
  phone?: string | null;
  emp_id?: string | null;
  team_name?: string | null;
  counsellor_id?: string | null;
  counsellor_name?: string | null;
  counsellor_call_sign?: string | null;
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
  comment: string | null;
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
  request_id: string;
  category: DocumentCategory;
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

export interface PaginationParams {
  limit?: number;
  cursor?: string;
  status?: RequestStatus;
  search?: string;
}

export interface PaginatedResponse<T> {
  data: T[];
  nextCursor: string | null;
  hasMore: boolean;
  total?: number;
}
