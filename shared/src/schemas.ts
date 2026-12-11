import { z } from 'zod';

export const UserRoleSchema = z.enum(['student', 'faculty', 'admin']);
export const FacultyDesignationSchema = z.enum([
  'student_counsellor',
  'laukya',
  'raju',
  'suresh',
  'general_faculty'
]);
export const UserStatusSchema = z.enum(['active', 'deactivated']);
export const RequestStatusSchema = z.enum([
  'Pending',
  'Partially Approved',
  'Approved',
  'Rejected',
  'Proof Pending',
  'Completed'
]);
export const RequestTypeSchema = z.enum(['event', 'medical']);
export const DecisionTypeSchema = z.enum(['approved', 'rejected']);
export const DocumentCategorySchema = z.enum(['medical_proof', 'event_proof']);

// Login Schema
export const LoginSchema = z.object({
  email: z.string().email('Please enter a valid institutional email address').trim().toLowerCase(),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  turnstileToken: z.string().optional()
});
export type LoginInput = z.infer<typeof LoginSchema>;

// Password Reset Request Schema
export const PasswordResetRequestSchema = z.object({
  email: z.string().email('Please enter a valid institutional email address').trim().toLowerCase(),
  turnstileToken: z.string().optional()
});
export type PasswordResetRequestInput = z.infer<typeof PasswordResetRequestSchema>;

// Password Update Schema
export const PasswordUpdateSchema = z.object({
  password: z.string().min(8, 'Password must be at least 8 characters')
});
export type PasswordUpdateInput = z.infer<typeof PasswordUpdateSchema>;

// Self-registration Schema (Optional, controlled by feature flag)
export const StudentRegisterSchema = z.object({
  email: z.string().email('Valid institutional email required').trim().toLowerCase(),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  name: z.string().min(2, 'Name must be at least 2 characters').max(100),
  dept: z.string().min(2, 'Department is required').max(50),
  turnstileToken: z.string().optional()
});
export type StudentRegisterInput = z.infer<typeof StudentRegisterSchema>;

// Event Request Creation Schema
export const CreateEventRequestSchema = z
  .object({
    eventName: z.string().min(3, 'Event name must be at least 3 characters').max(150),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Start date must be in YYYY-MM-DD format'),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'End date must be in YYYY-MM-DD format'),
    venue: z.string().min(2, 'Venue is required').max(150),
    purpose: z.string().min(10, 'Purpose must be at least 10 characters').max(500),
    details: z.string().min(10, 'Details must be at least 10 characters').max(2000),
    idempotencyKey: z.string().uuid('Idempotency key must be a valid UUID')
  })
  .refine(
    (data) => new Date(data.endDate) >= new Date(data.startDate),
    {
      message: 'End date cannot be earlier than start date',
      path: ['endDate']
    }
  );
export type CreateEventRequestInput = z.infer<typeof CreateEventRequestSchema>;

// Medical Request Creation Schema
export const CreateMedicalRequestSchema = z
  .object({
    leaveStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Start date must be in YYYY-MM-DD format'),
    leaveEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'End date must be in YYYY-MM-DD format'),
    reason: z.string().min(10, 'Reason must be at least 10 characters').max(1000),
    idempotencyKey: z.string().uuid('Idempotency key must be a valid UUID')
  })
  .refine(
    (data) => new Date(data.leaveEnd) >= new Date(data.leaveStart),
    {
      message: 'Leave end date cannot be earlier than start date',
      path: ['leaveEnd']
    }
  );
export type CreateMedicalRequestInput = z.infer<typeof CreateMedicalRequestSchema>;

// Approval Decision Schema
// When rejecting, a comment is required
export const DecisionSchema = z
  .object({
    requestType: RequestTypeSchema,
    requestId: z.string().uuid(),
    decision: DecisionTypeSchema,
    comment: z.string().max(500).optional().nullable(),
    expectedVersion: z.number().int().nonnegative(),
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

// Mark Event Completed Schema (by authorized reviewer like Student Counsellor)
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
  dept: z.string().min(2, 'Department is required').max(50),
  facultyDesignation: FacultyDesignationSchema,
  initialPassword: z.string().min(8, 'Password must be at least 8 characters')
});
export type CreateFacultyInput = z.infer<typeof CreateFacultySchema>;

// Admin Update Profile Status Schema
export const UpdateProfileStatusSchema = z.object({
  userId: z.string().uuid(),
  status: UserStatusSchema.optional(),
  role: UserRoleSchema.optional(),
  facultyDesignation: FacultyDesignationSchema.optional().nullable()
});
export type UpdateProfileStatusInput = z.infer<typeof UpdateProfileStatusSchema>;

// Pagination Query Schema
export const PaginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().optional(),
  status: RequestStatusSchema.optional(),
  search: z.string().max(100).optional()
});
export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;
