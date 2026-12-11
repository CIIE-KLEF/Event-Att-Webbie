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

export interface Profile {
  id: string;
  role: UserRole;
  faculty_designation?: FacultyDesignation | null;
  status: UserStatus;
  name: string;
  dept: string;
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
  approver_role: FacultyDesignation;
  decision: DecisionType;
  comment: string | null;
  decided_at: string;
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
