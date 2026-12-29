import { z } from 'zod';
import { PERMISSION_KEYS } from './types';

export const UserRoleSchema = z.enum(['student', 'faculty', 'admin']);
export const FacultyDesignationSchema = z.enum([
  'professor',
  'hod',
  'assistant_professor',
  'deputy_hod',
  'associate_professor'
]);
// Any designation: a predefined one or custom text (the Worker stores one copy per name).
export const DesignationInputSchema = z.string().trim().min(2, 'Designation must be at least 2 characters').max(80);
export const UserStatusSchema = z.enum(['active', 'deactivated']);
export const RequestStatusSchema = z.enum([
  'Pending',
  'Partially Approved',
  'Approved',
  'Rejected',
  'Proof Pending',
  'Completed'
]);
export const RequestTypeSchema = z.literal('event');
export const DecisionTypeSchema = z.enum(['approved', 'rejected']);
export const DocumentCategorySchema = z.literal('event_proof');
export const PermissionKeySchema = z.enum(PERMISSION_KEYS);
export const FacultyPermissionsSchema = z.object({
  permissions: z.array(PermissionKeySchema).max(PERMISSION_KEYS.length)
});
export type FacultyPermissionsInput = z.infer<typeof FacultyPermissionsSchema>;

export const phoneField = z.string().trim().regex(/^\d{10}$/, 'Phone number must be exactly 10 digits');

// Student year code: Y23, Y24 or Y25 only.
export const yearField = z.string().trim().regex(/^Y(23|24|25)$/, 'Year must be Y23, Y24 or Y25');

// Student program type: Regular or PBL.
export const ProgramTypeSchema = z.enum(['Regular', 'PBL']);
export type ProgramTypeInput = z.infer<typeof ProgramTypeSchema>;

// Accepts common spellings from spreadsheets: regular/reg -> Regular, pbl -> PBL.
export const programTypeField = z.preprocess((value) => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (text === '') return null;
  const lower = text.toLowerCase();
  if (lower === 'regular' || lower === 'reg') return 'Regular';
  if (lower === 'pbl') return 'PBL';
  return text;
}, ProgramTypeSchema.nullable().optional());

const teamMemberSchema = z.object({
  name: z.string().trim().min(2, 'Member name is required').max(100),
  id: z.string().trim().min(1, 'Member ID is required').max(50),
  phone: phoneField,
  year: yearField
});
export type TeamMemberInput = z.infer<typeof teamMemberSchema>;

// Login Schema
// Lets the login page ask for an authenticator code before the password is sent.
export const EmailCheckSchema = z.object({
  email: z.string().email().trim().toLowerCase()
});

export const LoginSchema = z.object({
  email: z.string().email('Please enter a valid institutional email address').trim().toLowerCase(),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  captchaId: z.string().min(1).max(64),
  captchaAnswer: z.string().trim().min(1).max(10)
});
export type LoginInput = z.infer<typeof LoginSchema>;

// Password Reset Request Schema
export const PasswordResetRequestSchema = z.object({
  email: z.string().email('Please enter a valid institutional email address').trim().toLowerCase(),
  captchaId: z.string().min(1).max(64),
  captchaAnswer: z.string().trim().min(1).max(10)
});
export type PasswordResetRequestInput = z.infer<typeof PasswordResetRequestSchema>;

// Password Update Schema
export const PasswordUpdateSchema = z.object({
  password: z.string().min(8, 'Password must be at least 8 characters')
});
export type PasswordUpdateInput = z.infer<typeof PasswordUpdateSchema>;

// Strong permanent password for faculty first-time onboarding.
export const StrongPasswordSchema = z
  .string()
  .min(12, 'Use at least 12 characters')
  .max(72, 'Use at most 72 characters')
  .regex(/[a-z]/, 'Add a small letter')
  .regex(/[A-Z]/, 'Add a capital letter')
  .regex(/[0-9]/, 'Add a number')
  .regex(/[^A-Za-z0-9]/, 'Add a symbol');

export const OnboardingPasswordSchema = z
  .object({
    password: StrongPasswordSchema,
    confirmPassword: z.string()
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'The passwords do not match',
    path: ['confirmPassword']
  });
export type OnboardingPasswordInput = z.infer<typeof OnboardingPasswordSchema>;

export const MfaCodeSchema = z.object({
  code: z.string().trim().min(6, 'Enter the 6-digit code').max(20)
});
export type MfaCodeInput = z.infer<typeof MfaCodeSchema>;

export const MfaChallengeSchema = z.object({
  ticket: z.string().min(10),
  code: z.string().trim().min(6).max(20)
});
export type MfaChallengeInput = z.infer<typeof MfaChallengeSchema>;

// Student self-registration (email + password + name + student details)
export const StudentRegisterSchema = z.object({
  email: z.string().email('Valid institutional email required').trim().toLowerCase(),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  captchaId: z.string().min(1).max(64),
  captchaAnswer: z.string().trim().min(1).max(10),
  name: z.string().min(2, 'Name must be at least 2 characters').max(100),
  dept: z.string().min(2, 'Branch is required').max(80),
  studentId: z.string().trim().min(1, 'Student ID is required').max(50),
  year: yearField,
  phone: phoneField
});
export type StudentRegisterInput = z.infer<typeof StudentRegisterSchema>;

// Own profile update (student or faculty)
export const ProfileUpdateSchema = z.object({
  name: z.string().min(2).max(100).optional(),
  dept: z.string().min(2).max(80).optional(),
  phone: phoneField.optional().nullable(),
  year: yearField.optional().nullable(),
  studentId: z.string().trim().max(50).optional().nullable(),
  empId: z.string().trim().max(50).optional().nullable(),
  displayName: z.string().trim().max(80).optional().nullable(),
  avatarUrl: z
    .string()
    .max(400000, 'The picture is too large')
    .regex(/^data:image\/(png|jpeg|webp);base64,/, 'The picture must be a PNG, JPEG or WebP image')
    .optional()
    .nullable()
});
export type ProfileUpdateInput = z.infer<typeof ProfileUpdateSchema>;

// Event Request Creation Schema
export const CreateEventRequestSchema = z
  .object({
    eventName: z.string().min(3, 'Event name must be at least 3 characters').max(150),
    eventCategory: z.preprocess(
      (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
      z.string().trim().max(80).optional()
    ),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Start date must be in YYYY-MM-DD format'),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'End date must be in YYYY-MM-DD format'),
    venue: z.string().min(2, 'Venue is required').max(150),
    purpose: z.string().min(10, 'Purpose must be at least 10 characters').max(500),
    details: z.string().min(10, 'Details must be at least 10 characters').max(2000),
    requesterName: z.string().trim().min(2, 'Your name is required').max(100),
    requesterId: z.string().trim().min(1, 'Your student ID is required').max(50),
    requesterPhone: phoneField,
    requesterYear: yearField,
    teamName: z.string().trim().min(2, 'Team name is required').max(100),
    teamLeaderName: z.string().trim().min(2, 'Team leader name is required').max(100),
    teamLeaderId: z.string().trim().min(1, 'Team leader ID is required').max(50),
    teamLeaderPhone: phoneField,
    teamLeaderYear: yearField,
    members: z.array(teamMemberSchema).max(30, 'A team can have at most 30 members').default([]),
    idempotencyKey: z.string().uuid('Idempotency key must be a valid UUID')
  })
  .refine((data) => new Date(data.endDate) >= new Date(data.startDate), {
    message: 'End date cannot be earlier than start date',
    path: ['endDate']
  });
export type CreateEventRequestInput = z.infer<typeof CreateEventRequestSchema>;

// Events (opportunity listings managed by admins and permitted faculty)
export const EventStatusSchema = z.enum(['draft', 'published', 'archived']);
export const EventModeSchema = z.enum(['online', 'offline', 'hybrid']);

// Empty form fields arrive as "". Store them as null instead.
const emptyToNull = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? null : value);
const optionalText = (max: number) =>
  z.preprocess(emptyToNull, z.string().trim().max(max).nullable().optional());
const optionalUrl = z.preprocess(
  emptyToNull,
  z.string().trim().url('Enter a full link starting with http:// or https://').max(500).nullable().optional()
);
const optionalDeadline = z.preprocess(
  emptyToNull,
  z.string().trim().datetime({ offset: true, message: 'Deadline must be a full date and time' }).nullable().optional()
);

export const EventInputSchema = z.object({
  title: z.string().trim().min(3, 'Title must be at least 3 characters').max(200),
  organisation: z.string().trim().min(2, 'Organisation is required').max(200),
  category: z.string().trim().min(2, 'Category is required').max(100),
  shortDescription: optionalText(300),
  description: z.string().trim().min(10, 'Description must be at least 10 characters').max(10000),
  eligibility: optionalText(3000),
  location: optionalText(200),
  eventMode: z.preprocess(emptyToNull, EventModeSchema.nullable().optional()),
  applicationDeadline: optionalDeadline,
  timezone: optionalText(80),
  registrationUrl: optionalUrl,
  officialWebsite: optionalUrl,
  benefits: optionalText(3000),
  importantDates: optionalText(3000),
  requiredDocuments: optionalText(3000),
  contactInfo: optionalText(1000)
});
export type EventInput = z.infer<typeof EventInputSchema>;

export const EventUpdateSchema = EventInputSchema.partial();
export type EventUpdateInput = z.infer<typeof EventUpdateSchema>;

export const EventStatusChangeSchema = z.object({ status: EventStatusSchema });

export const EventImportSchema = z.object({
  rows: z.array(z.unknown()).min(1, 'Add at least one row').max(200, 'Import at most 200 rows at a time')
});

// Approval Decision Schema
export const DecisionSchema = z
  .object({
    requestType: RequestTypeSchema,
    requestId: z.string().uuid(),
    decision: DecisionTypeSchema,
    /** Private internal note. Only the author can read it later. */
    comment: z.string().max(500).optional().nullable(),
    /** Optional note the approver chooses to show to the student. */
    publicResponse: z.string().max(500).optional().nullable(),
    expectedVersion: z.number().int().nonnegative(),
    /** Admin only: decide on behalf of a named approval step. */
    approverKey: z.string().max(120).optional().nullable(),
    idempotencyKey: z.string().uuid('Idempotency key must be a valid UUID')
  })
  .refine(
    (data) => {
      if (data.decision === 'rejected') {
        return !!data.comment && data.comment.trim().length >= 5;
      }
      return true;
    },
    {
      message: 'A detailed reason (at least 5 characters) is required when rejecting a request',
      path: ['comment']
    }
  );
export type DecisionInput = z.infer<typeof DecisionSchema>;

// Mark Event Completed Schema
export const MarkCompletedSchema = z.object({
  requestId: z.string().uuid(),
  expectedVersion: z.number().int().nonnegative(),
  comment: z.string().max(500).optional(),
  idempotencyKey: z.string().uuid()
});
export type MarkCompletedInput = z.infer<typeof MarkCompletedSchema>;

// Admin Create Faculty Schema
export const CreateFacultySchema = z.object({
  email: z.string().email('Institutional email required').trim().toLowerCase(),
  name: z.string().min(2, 'Name must be at least 2 characters').max(100),
  dept: z.string().min(2, 'Department is required').max(80),
  empId: z.string().trim().max(50).optional().nullable(),
  phone: phoneField.optional().nullable(),
  displayName: z.string().trim().max(80).optional().nullable(),
  designation: DesignationInputSchema,
  isCounsellor: z.boolean().optional(),
  initialPassword: z.string().min(8, 'Password must be at least 8 characters').optional()
});
export type CreateFacultyInput = z.infer<typeof CreateFacultySchema>;

// Admin Create Student Schema
export const CreateStudentSchema = z.object({
  email: z.string().email('Institutional email required').trim().toLowerCase(),
  name: z.string().min(2, 'Name must be at least 2 characters').max(100),
  dept: z.string().min(2, 'Department is required').max(80),
  studentId: z.string().trim().min(1, 'Student ID is required').max(50),
  year: yearField,
  programType: programTypeField,
  phone: phoneField.optional().nullable(),
  teamName: z.string().trim().max(100).optional().nullable(),
  counsellorId: z.string().uuid('Counsellor must be a valid faculty account').optional().nullable(),
  initialPassword: z.string().min(8, 'Password must be at least 8 characters').optional()
});
export type CreateStudentInput = z.infer<typeof CreateStudentSchema>;

// Admin Update Profile Schema (admin can edit every detail)
export const UpdateProfileStatusSchema = z.object({
  userId: z.string().uuid().optional(),
  status: UserStatusSchema.optional(),
  role: UserRoleSchema.optional(),
  designation: DesignationInputSchema.optional().nullable(),
  isCounsellor: z.boolean().optional(),
  name: z.string().min(2).max(100).optional(),
  dept: z.string().min(2).max(80).optional(),
  phone: phoneField.optional().nullable(),
  year: yearField.optional().nullable(),
  programType: programTypeField,
  studentId: z.string().trim().max(50).optional().nullable(),
  empId: z.string().trim().max(50).optional().nullable(),
  displayName: z.string().trim().max(80).optional().nullable(),
  teamName: z.string().trim().max(100).optional().nullable(),
  counsellorId: z.string().uuid().optional().nullable(),
  email: z.string().email().trim().toLowerCase().optional(),
  avatarUrl: z
    .string()
    .max(400000, 'The picture is too large')
    .regex(/^data:image\/(png|jpeg|webp);base64,/, 'The picture must be a PNG, JPEG or WebP image')
    .optional()
    .nullable(),
  password: z.string().min(8).optional()
});
export type UpdateProfileStatusInput = z.infer<typeof UpdateProfileStatusSchema>;

// Admin approval hierarchy step
export const ApprovalStepSchema = z.object({
  requestType: RequestTypeSchema,
  stepOrder: z.number().int().min(1).max(20),
  approverKey: z.string().min(1).max(120),
  callSign: z.string().min(1).max(80),
  active: z.boolean().optional()
});
export type ApprovalStepInput = z.infer<typeof ApprovalStepSchema>;

export const UpdateApprovalStepSchema = ApprovalStepSchema.partial().omit({ requestType: true });
export type UpdateApprovalStepInput = z.infer<typeof UpdateApprovalStepSchema>;

// Admin Excel import. Rows are header-mapped in the browser, then
// validated and classified again in the Worker.
export const ImportRowSchema = z.object({
  kind: z.enum(['student', 'faculty']).optional(),
  name: z.string().trim().min(2, 'Name is required').max(100),
  email: z.string().email('Valid email required').trim().toLowerCase(),
  studentId: z.string().trim().max(50).optional().nullable(),
  empId: z.string().trim().max(50).optional().nullable(),
  year: yearField.optional().nullable(),
  programType: programTypeField,
  phone: phoneField.optional().nullable(),
  dept: z.string().trim().max(80).optional().nullable(),
  teamName: z.string().trim().max(100).optional().nullable(),
  counsellor: z.string().trim().max(150).optional().nullable(),
  designation: z.string().trim().max(40).optional().nullable(),
  isCounsellor: z.boolean().optional()
});
export type ImportRowInput = z.infer<typeof ImportRowSchema>;

export const ImportStudentsSchema = z.object({
  rows: z.array(ImportRowSchema).min(1, 'At least one row is required').max(100, 'Import at most 100 rows at a time'),
  defaultPassword: z.string().min(8).max(72).optional()
});
export type ImportStudentsInput = z.infer<typeof ImportStudentsSchema>;

// Bulk update students (admin, students only)
export const BulkUpdateStudentsSchema = z
  .object({
    ids: z.array(z.string().uuid()).min(1, 'Select at least one student').max(50, 'Update at most 50 students at a time'),
    year: yearField.optional().nullable(),
    programType: programTypeField,
    dept: z.string().trim().min(2).max(80).optional().nullable(),
    teamName: z.string().trim().max(100).optional().nullable(),
    counsellorId: z.string().uuid().optional().nullable(),
    status: UserStatusSchema.optional()
  })
  .refine(
    (data) =>
      data.year !== undefined ||
      data.programType !== undefined ||
      data.dept !== undefined ||
      data.teamName !== undefined ||
      data.counsellorId !== undefined ||
      data.status !== undefined,
    { message: 'Choose at least one field to change' }
  );
export type BulkUpdateStudentsInput = z.infer<typeof BulkUpdateStudentsSchema>;

export const BulkDeleteStudentsSchema = z.object({
  ids: z.array(z.string().uuid()).min(1, 'Select at least one student').max(50, 'Remove at most 50 students at a time')
});
export type BulkDeleteStudentsInput = z.infer<typeof BulkDeleteStudentsSchema>;

export const ReportKindSchema = z.enum(['complete', 'batch', 'mentor', 'student', 'weekly', 'monthly', 'event']);
export type ReportKindInput = z.infer<typeof ReportKindSchema>;

// Mentor mapping management (primary administrator only)
export const AssignMentorSchema = z.object({
  mentorId: z.string().uuid('Select a valid faculty mentor'),
  studentIds: z
    .array(z.string().uuid('Student ID must be valid'))
    .min(1, 'Select at least one student')
    .max(500, 'Assign at most 500 students at once')
});
export type AssignMentorInput = z.infer<typeof AssignMentorSchema>;

export const MentorImportRowSchema = z.object({
  studentId: z.string().trim().min(1, 'Student registration ID is required').max(50),
  mentorEmail: z.string().email('Mentor email is required').trim().toLowerCase(),
  mentorEmpId: z.string().trim().max(50).optional().nullable()
});
export type MentorImportRowInput = z.infer<typeof MentorImportRowSchema>;

export const MentorImportSchema = z.object({
  rows: z.array(MentorImportRowSchema).min(1, 'Add at least one row').max(200, 'Import at most 200 rows at a time')
});
export type MentorImportInput = z.infer<typeof MentorImportSchema>;

// Pagination Query Schema
export const PaginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().optional(),
  status: RequestStatusSchema.optional(),
  search: z.string().max(100).optional()
});
export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;
