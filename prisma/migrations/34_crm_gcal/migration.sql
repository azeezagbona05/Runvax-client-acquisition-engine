-- Google Calendar sync for CRM scheduling. Additive only: nullable or defaulted columns on the tables created in 33_crm_scheduling.
ALTER TABLE `CrmSchedulingSettings` ADD COLUMN `gcalSync` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `gcalInvite` BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE `CrmStaff` ADD COLUMN `gcalCalendarId` VARCHAR(190) NULL;

ALTER TABLE `CrmAppointment` ADD COLUMN `gcalCalendarId` VARCHAR(190) NULL,
    ADD COLUMN `gcalSyncState` VARCHAR(10) NULL,
    ADD COLUMN `gcalSyncedAt` DATETIME(3) NULL;

CREATE INDEX `CrmAppointment_gcalSyncState_startsAt_idx` ON `CrmAppointment`(`gcalSyncState`, `startsAt`);
