-- READ-ONLY verification for the multi-tenant rollout (migrations 26-29 + backfills). Run on STAGING after each step, and on production only after approval.
-- mysql ... < scripts/tenant/verify-rollout.sql   (needs a client that can authenticate; see docs/multitenant/staging-readiness.md)

-- 1. schema present
SELECT 'cols' AS chk, table_name, column_name FROM information_schema.columns WHERE table_schema = DATABASE() AND
  ((table_name IN ('OutreachCampaign','OutreachLead','CampaignTemplate','CustomAgent','LeadAssignment','CrmTask','CrmNote','Prospect') AND column_name = 'orgId')
   OR (table_name = 'OutreachCampaign' AND column_name IN ('senderKind','waSenderKind'))
   OR (table_name = 'Prospect' AND column_name IN ('deletedAt','deletedById'))) ORDER BY table_name, column_name;
SELECT 'tables' AS chk, table_name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('OrgIntegration','OrgBrief');
SELECT 'prospect indexes' AS chk, index_name, non_unique, GROUP_CONCAT(column_name ORDER BY seq_in_index) cols FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'Prospect' GROUP BY index_name, non_unique;
-- expect: Prospect_orgId_businessId_key (unique, orgId,businessId); Prospect_userId_businessId_idx (non-unique); NO Prospect_userId_businessId_key; NO Prospect_orgId_businessId_idx

-- 2. backfill completeness (every figure must be 0)
SELECT 'users without personal org' AS chk, COUNT(*) AS n FROM User u WHERE NOT EXISTS (SELECT 1 FROM Membership m JOIN Organization o ON o.id = m.orgId WHERE m.userId = u.id AND o.kind = 'personal');
SELECT 'OutreachCampaign orgId NULL' AS chk, COUNT(*) AS n FROM OutreachCampaign WHERE orgId IS NULL;
SELECT 'OutreachLead orgId NULL' AS chk, COUNT(*) AS n FROM OutreachLead WHERE orgId IS NULL;
SELECT 'CampaignTemplate orgId NULL' AS chk, COUNT(*) AS n FROM CampaignTemplate WHERE orgId IS NULL;
SELECT 'CustomAgent orgId NULL' AS chk, COUNT(*) AS n FROM CustomAgent WHERE orgId IS NULL;
SELECT 'LeadAssignment orgId NULL' AS chk, COUNT(*) AS n FROM LeadAssignment WHERE orgId IS NULL;
SELECT 'CrmTask orgId NULL' AS chk, COUNT(*) AS n FROM CrmTask WHERE orgId IS NULL;
SELECT 'CrmNote orgId NULL' AS chk, COUNT(*) AS n FROM CrmNote WHERE orgId IS NULL;
SELECT 'Prospect orgId NULL' AS chk, COUNT(*) AS n FROM Prospect WHERE orgId IS NULL;

-- 3. ownership is consistent: a row's organization is one its owner belongs to (every figure must be 0)
SELECT 'campaign in an org its owner is not in' AS chk, COUNT(*) AS n FROM OutreachCampaign c WHERE c.orgId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM Membership m WHERE m.orgId = c.orgId AND m.userId = c.userId AND m.status = 'active');
SELECT 'prospect in an org its owner is not in' AS chk, COUNT(*) AS n FROM Prospect p WHERE p.orgId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM Membership m WHERE m.orgId = p.orgId AND m.userId = p.userId AND m.status = 'active');
SELECT 'lead org differs from its campaign org' AS chk, COUNT(*) AS n FROM OutreachLead l JOIN OutreachCampaign c ON c.id = l.campaignId WHERE l.orgId <> c.orgId;
SELECT 'duplicate live prospect per org+business' AS chk, COUNT(*) AS n FROM (SELECT orgId, businessId FROM Prospect WHERE orgId IS NOT NULL AND deletedAt IS NULL GROUP BY orgId, businessId HAVING COUNT(*) > 1) x;

-- 4. nothing else moved (compare with the baseline taken before the rollout)
SELECT 'counts' AS chk, (SELECT COUNT(*) FROM User) users, (SELECT COUNT(*) FROM Prospect) prospects, (SELECT COUNT(*) FROM OutreachCampaign) campaigns, (SELECT COUNT(*) FROM OutreachLead) leads,
  (SELECT COUNT(*) FROM EmailWallet) wallets, (SELECT COUNT(*) FROM AtlasBrief) atlas, (SELECT COUNT(*) FROM BillingBrief) billing, (SELECT COUNT(*) FROM Membership) memberships, (SELECT COUNT(*) FROM Organization) orgs;
SELECT 'soft-deleted prospects' AS chk, COUNT(*) AS n FROM Prospect WHERE deletedAt IS NOT NULL; -- expect 0 right after migration
