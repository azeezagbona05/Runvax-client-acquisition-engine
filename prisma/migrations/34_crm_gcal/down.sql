-- Rollback for 34_crm_gcal. Removes only the Google Calendar columns; appointments and settings are untouched.
DROP INDEX `CrmAppointment_gcalSyncState_startsAt_idx` ON `CrmAppointment`;
ALTER TABLE `CrmAppointment` DROP COLUMN `gcalCalendarId`, DROP COLUMN `gcalSyncState`, DROP COLUMN `gcalSyncedAt`;
ALTER TABLE `CrmStaff` DROP COLUMN `gcalCalendarId`;
ALTER TABLE `CrmSchedulingSettings` DROP COLUMN `gcalSync`, DROP COLUMN `gcalInvite`;
