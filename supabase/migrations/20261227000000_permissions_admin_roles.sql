-- Add permissions for a second administrator: reset accounts, change access and view logs.
-- No table data is changed.
alter table faculty_permissions drop constraint if exists faculty_permissions_permission_key_check;

alter table faculty_permissions
  add constraint faculty_permissions_permission_key_check
  check (
    permission_key in (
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
    )
  );
