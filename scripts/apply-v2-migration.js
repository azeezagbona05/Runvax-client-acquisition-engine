// Applies ONLY the additive migrations the app needs beyond the base schema, using the same database driver as the app:
//   4_lifecycle_emails     -> new table LifecycleEmail (which lifecycle email each user has received)
//   5_outreach_campaigns   -> new tables OutreachCampaign, OutreachLead
//   6_acquisition_pipeline -> new tables CampaignReply, CampaignLog + 7 new columns on OutreachLead
//   7_campaign_templates   -> new table CampaignTemplate
//   9_email_credits        -> new tables EmailWallet, EmailCreditLedger
//   8_integration_connections -> new table IntegrationConnection
//   10_whatsapp_campaigns  -> new table LeadWhatsApp
//   11_custom_agents       -> new tables CustomAgent, CustomAgentPost, CustomAgentChat
//   12_knowledge_base      -> new tables KnowledgeSource, KnowledgeChunk
//   13_site_settings       -> new table SiteSetting (admin Site controls)
//   14_platform_campaigns  -> new table PlatformCampaign (admin campaigns for RUNVAX users)
//   15_support_tickets     -> new tables SupportTicket, SupportMessage (Help & support ticketing)
//   16_career_agent        -> new tables CareerProfile, CareerDocument, CareerPreference, CareerAgentEvent
//   17_career_jobs         -> new tables JobListing, JobMatch (Career Agent job discovery)
//   18_career_applications -> new table JobApplication (prepared applications + approvals)
//   19_career_management   -> new tables CareerResponse, CareerInterview (employer replies, interviews)
//   20_career_submissions  -> new table ApplicationSubmission (auto-submit queue + evidence)
//   23_growth_foundation   -> new tables GrowthVisit, GrowthAttribution (Growth Command Centre)
//   24_payment_safety      -> new tables PaymentEvent, SubscriptionHistory, PaymentRefund + User.graceEndsAt, Payment.currency/provider (multi-tenant phase 0b)
//   25_org_core            -> new tables Organization, Membership, Invitation, OrganizationSettings, OrgAuditLog, BackfillCheckpoint (multi-tenant phase 1)
//   26_org_ownership_core  -> new nullable column orgId (+ index) on OutreachCampaign, OutreachLead, CampaignTemplate, CustomAgent (multi-tenant phase 2, first tranche)
//   27_org_team_crm        -> new nullable column orgId (+ index) on LeadAssignment, CrmTask, CrmNote (multi-tenant phase 2, tranche 2a)
//   28_org_integrations_prospects -> Prospect.orgId, OutreachCampaign.senderKind (default 'personal'), new tables OrgIntegration, OrgBrief (multi-tenant phase 2, tranche 2b)
//   30,31,33,34,35        -> CRM: new Crm* tables, plus columns on those tables only
//   61_growth_content, 62_growth_phase4, 63_growth_actions -> Growth Command Centre phases 2 to 5 (new Growth* tables only)
//   45_campaign_funnel -> CampaignStudio.funnel (JSON, nullable: receptionist + sequences attached to a campaign)
//   53_enrichment_jobs -> EnrichmentJob, EnrichmentItem (new tables: queued find/verify email jobs on saved lists)
//   50_lead_lists -> LeadList, LeadListItem (new tables)
//   49_org_email_credits -> EmailCreditLedger.orgId (+ unique/index), OrgEmailWallet (shared organization credit pool; moves existing history and balances to personal orgs)
//   50_visibility_webhooks -> ContentWebhook, ContentWebhookDelivery (new tables)
//   48_visibility_seo_keywords -> SeoAudit, SeoPage, SeoIssue, Keyword (new tables)
//   47_visibility_content_pipeline -> ContentOpportunity, ContentJob (new tables)
//   52_org_domains_dns -> OrgDomain, OrgDnsRecord (new tables)
//   51_api_key_scopes -> ContentApiKey.scopes, ContentApiKey.expiresAt (nullable columns)
//   46_visibility_content_api -> BlogPost, BlogCategory, BlogTag (+ joins), ContentApiKey, ContentApiRequestLog (new tables)
//   29_prospect_org_unique_wa_sender -> Prospect: unique key becomes (orgId, businessId) instead of (userId, businessId), soft-delete columns; OutreachCampaign.waSenderKind (multi-tenant phase 2)
// Additive only. Each migration is skipped if it is already applied, so it is safe to run twice.
// It never touches migrations 0-3 or any existing RUNVAX 1.0 table. Pass --yes to skip the confirmation prompt.
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
require(path.join(root, 'node_modules/dotenv')).config({ path: path.join(root, '.env') });
const { PrismaClient } = require(path.join(root, 'node_modules/@prisma/client'));

const MIGRATIONS = [
  { dir: '1_industry_acquisition', tables: ['AcquisitionProspect', 'AcquisitionSource', 'AcquisitionDecisionMaker', 'AcquisitionFinding', 'AcquisitionRecommendation', 'AcquisitionDraft', 'AcquisitionApproval', 'AcquisitionSuppression', 'AcquisitionTask', 'AcquisitionAgentRun', 'AcquisitionPipelineEvent'], columns: [] },
  { dir: '2_acquisition_intelligence', tables: ['AcquisitionCandidate', 'AcquisitionImportBatch', 'AcquisitionIdentity', 'AcquisitionSignal', 'AcquisitionScore', 'AcquisitionPageCache', 'AcquisitionProviderUsage'], columns: [], extraColumns: ['AcquisitionProspect.area', 'AcquisitionProspect.candidateId', 'AcquisitionProspect.crmConflict', 'AcquisitionProspect.importBatchId', 'AcquisitionProspect.lastScoredAt', 'AcquisitionProspect.orgDomain', 'AcquisitionSource.httpStatus', 'AcquisitionSource.method', 'AcquisitionSource.robotsAllowed', 'AcquisitionDecisionMaker.contactKey', 'AcquisitionDecisionMaker.evidenceQuote', 'AcquisitionDecisionMaker.flags', 'AcquisitionDecisionMaker.kind', 'AcquisitionDecisionMaker.lastVerifiedAt', 'AcquisitionDecisionMaker.lawfulBasis', 'AcquisitionDecisionMaker.mxValid', 'AcquisitionDecisionMaker.phone', 'AcquisitionDecisionMaker.retainUntil', 'AcquisitionDecisionMaker.sourceNote', 'AcquisitionDecisionMaker.sourceUrl', 'AcquisitionFinding.findingKey', 'AcquisitionFinding.signalIds', 'AcquisitionRecommendation.offerStatusAtTime', 'AcquisitionRecommendation.scoreId', 'AcquisitionSuppression.expiresAt', 'AcquisitionSuppression.valueHash'] },
  { dir: '3_sales_workflow', tables: ['AcquisitionOutcome'], columns: [], extraColumns: ['AcquisitionDraft.evidenceHash', 'AcquisitionDraft.evidenceSignalIds', 'AcquisitionDraft.industryConfigVersion', 'AcquisitionDraft.offerConfigVersion', 'AcquisitionDraft.offerHash', 'AcquisitionDraft.readiness', 'AcquisitionDraft.statusReason', 'AcquisitionApproval.evidenceHash', 'AcquisitionApproval.offerHash'] },
  { dir: '4_lifecycle_emails', tables: ['LifecycleEmail'], columns: [] },
  { dir: '5_outreach_campaigns', tables: ['OutreachCampaign', 'OutreachLead'], columns: [] },
  { dir: '6_acquisition_pipeline', tables: ['CampaignReply', 'CampaignLog'], columns: ['replyClass', 'pausedUntil', 'stage', 'demoAt', 'closedAt', 'dealValue', 'ownerNotifiedAt'] },
  { dir: '7_campaign_templates', tables: ['CampaignTemplate'], columns: [] },
  { dir: '8_integration_connections', tables: ['IntegrationConnection'], columns: [] },
  { dir: '10_whatsapp_campaigns', tables: ['LeadWhatsApp'], columns: [] },
  { dir: '9_email_credits', tables: ['EmailWallet', 'EmailCreditLedger'], columns: [] },
  { dir: '11_custom_agents', tables: ['CustomAgent', 'CustomAgentPost', 'CustomAgentChat'], columns: [] },
  { dir: '12_knowledge_base', tables: ['KnowledgeSource', 'KnowledgeChunk'], columns: [] },
  { dir: '13_site_settings', tables: ['SiteSetting'], columns: [] },
  { dir: '14_platform_campaigns', tables: ['PlatformCampaign'], columns: [] },
  { dir: '15_support_tickets', tables: ['SupportTicket', 'SupportMessage'], columns: [] },
  { dir: '16_career_agent', tables: ['CareerProfile', 'CareerDocument', 'CareerPreference', 'CareerAgentEvent'], columns: [] },
  { dir: '17_career_jobs', tables: ['JobListing', 'JobMatch'], columns: [] },
  { dir: '18_career_applications', tables: ['JobApplication'], columns: [] },
  { dir: '19_career_management', tables: ['CareerResponse', 'CareerInterview'], columns: [] },
  { dir: '20_career_submissions', tables: ['ApplicationSubmission'], columns: [] },
  { dir: '21_lead_appointments', tables: ['LeadAppointment'], columns: [] },
  { dir: '22_team_crm', tables: ['CrmMember', 'LeadAssignment', 'CrmTask', 'CrmNote'], columns: [] },
  { dir: '23_growth_foundation', tables: ['GrowthVisit', 'GrowthAttribution'], columns: [] },
  { dir: '24_payment_safety', tables: ['PaymentEvent', 'SubscriptionHistory', 'PaymentRefund'], columns: [], extraColumns: ['User.graceEndsAt', 'Payment.currency', 'Payment.provider'] },
  { dir: '25_org_core', tables: ['Organization', 'Membership', 'Invitation', 'OrganizationSettings', 'OrgAuditLog', 'BackfillCheckpoint'], columns: [] },
  { dir: '26_org_ownership_core', tables: [], columns: [], extraColumns: ['OutreachCampaign.orgId', 'OutreachLead.orgId', 'CampaignTemplate.orgId', 'CustomAgent.orgId'] },
  { dir: '27_org_team_crm', tables: [], columns: [], extraColumns: ['LeadAssignment.orgId', 'CrmTask.orgId', 'CrmNote.orgId'] },
  { dir: '28_org_integrations_prospects', tables: ['OrgIntegration', 'OrgBrief'], columns: [], extraColumns: ['Prospect.orgId', 'OutreachCampaign.senderKind'] },
  { dir: '29_prospect_org_unique_wa_sender', tables: [], columns: [], extraColumns: ['Prospect.deletedAt', 'Prospect.deletedById', 'OutreachCampaign.waSenderKind'] },
  { dir: '30_crm_core', tables: ['CrmProfile', 'CrmCompany', 'CrmContact', 'CrmContactCompany', 'CrmLead', 'CrmInteraction', 'CrmDuplicate', 'CrmCustomField'], columns: [] },
  { dir: '31_crm_conversations', tables: ['CrmConversation'], columns: [] },
  { dir: '33_crm_scheduling', tables: ['CrmSchedulingSettings', 'CrmLocation', 'CrmService', 'CrmStaff', 'CrmStaffService', 'CrmAvailabilityRule', 'CrmBlockedTime', 'CrmAppointment', 'CrmBookingAttempt'], columns: [] },
  { dir: '34_crm_gcal', tables: [], columns: [], extraColumns: ['CrmSchedulingSettings.gcalSync', 'CrmSchedulingSettings.gcalInvite', 'CrmStaff.gcalCalendarId', 'CrmAppointment.gcalCalendarId', 'CrmAppointment.gcalSyncState', 'CrmAppointment.gcalSyncedAt'] },
  { dir: '35_crm_automation', tables: ['CrmAutomation', 'CrmAutomationStep', 'CrmAutomationRun', 'CrmAutomationSend'], columns: [], extraColumns: ['CrmContact.emailOptOutAt'] },
  { dir: '32_campaign_studio', tables: ['CampaignStudio'], columns: [] },
  { dir: '33_campaign_pages', tables: ['CampaignPage'], columns: [] },
  { dir: '36_campaign_submissions', tables: ['CampaignSubmission'], columns: [] },
  { dir: '36_knowledge_discovery', tables: ['KnowledgePage', 'KnowledgeFact', 'KnowledgeScan', 'KnowledgeJob'], columns: [], extraColumns: ['KnowledgeSource.config', 'KnowledgeSource.lastScanAt', 'KnowledgeSource.lastSuccessAt', 'KnowledgeSource.nextScanAt', 'KnowledgeSource.orgId', 'KnowledgeChunk.contentHash', 'KnowledgeChunk.facet', 'KnowledgeChunk.orgId', 'KnowledgeChunk.pageId', 'KnowledgeChunk.sourceUrl'] },
  { dir: '37_campaign_tracking', tables: ['CampaignTracking', 'CampaignEvent'], columns: [] },
  { dir: '38_campaign_spend', tables: [], columns: [], extraColumns: ['CampaignStudio.adSpend', 'CampaignStudio.adSpendCurrency', 'CampaignStudio.adSpendUpdatedAt'] },
  { dir: '39_crm_tasks', tables: ['CrmContactTask'], columns: [] },
  { dir: '40_crm_profile_fields', tables: [], columns: [], extraColumns: ['CrmContact.address', 'CrmCompany.assigneeId'] },
  { dir: '41_crm_conversation_notes', tables: ['CrmConversationNote'], columns: [] },
  { dir: '42_crm_task_details', tables: [], columns: [], extraColumns: ['CrmContactTask.description', 'CrmContactTask.priority', 'CrmContactTask.source'] },
  { dir: '43_crm_pipeline', tables: ['CrmPipeline', 'CrmStage', 'CrmOpportunity'], columns: [], extraColumns: ['CrmContactTask.opportunityId'] },
  { dir: '44_campaign_forms', tables: ['CampaignForm'], columns: [], extraColumns: ['CampaignStudio.destination', 'CampaignSubmission.formId', 'CampaignSubmission.pageUrl', 'CampaignEvent.formId', 'CampaignEvent.pageUrl'] },
  { dir: '45_campaign_funnel', tables: [], columns: [], extraColumns: ['CampaignStudio.funnel'] },
  { dir: '46_visibility_content_api', tables: ['BlogPost', 'BlogCategory', 'BlogTag', 'BlogPostCategory', 'BlogPostTag', 'ContentApiKey', 'ContentApiRequestLog'], columns: [] },
  { dir: '47_visibility_content_pipeline', tables: ['ContentOpportunity', 'ContentJob'], columns: [] },
  { dir: '48_visibility_seo_keywords', tables: ['SeoAudit', 'SeoPage', 'SeoIssue', 'Keyword'], columns: [] },
  { dir: '51_api_key_scopes', tables: [], columns: [], extraColumns: ['ContentApiKey.scopes', 'ContentApiKey.expiresAt'] },
  { dir: '52_org_domains_dns', tables: ['OrgDomain', 'OrgDnsRecord'], columns: [] },
  { dir: '50_visibility_webhooks', tables: ['ContentWebhook', 'ContentWebhookDelivery'], columns: [] },
  { dir: '50_lead_lists', tables: ['LeadList', 'LeadListItem'], columns: [] },
  { dir: '53_enrichment_jobs', tables: ['EnrichmentJob', 'EnrichmentItem'], columns: [] },
  { dir: '49_org_email_credits', tables: ['OrgEmailWallet'], columns: [], extraColumns: ['EmailCreditLedger.orgId'] },
  { dir: '54_activity_logs', tables: [], columns: [], extraColumns: ['OrgAuditLog.actorRole', 'OrgAuditLog.actorLabel', 'OrgAuditLog.category', 'OrgAuditLog.stream', 'OrgAuditLog.dedupeKey', 'OrgAuditLog.targetName', 'OrgAuditLog.description', 'OrgAuditLog.beforeState', 'OrgAuditLog.afterState', 'OrgAuditLog.outcome', 'OrgAuditLog.requestId', 'OrgAuditLog.userAgent'], indexes: ['OrgAuditLog.OrgAuditLog_dedupeKey_key', 'OrgAuditLog.OrgAuditLog_orgId_stream_at_idx'] },
  { dir: '55_telegram_bot_studio', tables: ['TelegramBot', 'TelegramUpdate', 'TelegramContact'], columns: [] },
  { dir: '56_telegram_contact_crm_link', tables: [], columns: [], extraColumns: ['TelegramContact.crmContactId'], indexes: ['TelegramContact.TelegramContact_crmContactId_idx'] },
  { dir: '57_telegram_update_range_index', tables: [], columns: [], indexes: ['TelegramUpdate.TelegramUpdate_botId_receivedAt_idx'] },
  { dir: '58_whatsapp_bot_studio', tables: ['WhatsAppConnection', 'WhatsAppPhoneNumber', 'WhatsAppDeployment', 'WhatsAppEvent', 'WhatsAppContact', 'WhatsAppMessage', 'WhatsAppTemplate', 'WhatsAppOAuthState'], columns: [] },
  { dir: '59_whatsapp_phone_pin', tables: [], columns: [], extraColumns: ['WhatsAppPhoneNumber.sealedPin'] },
  { dir: '60_whatsapp_message_media', tables: [], columns: [], extraColumns: ['WhatsAppMessage.media'] },
  { dir: '61_growth_content', tables: ['GrowthContent'], columns: [] },
  { dir: '62_growth_phase4', tables: ['GrowthPrompt', 'GrowthAiCheck', 'GrowthLink', 'GrowthSocialPost', 'GrowthCampaign', 'GrowthRun'], columns: [] },
  { dir: '63_growth_actions', tables: ['GrowthAction'], columns: [] },
  { dir: '64_site_connections', tables: ['SiteConnection', 'SitePublication'], columns: [] },
  // 65 to 72 were applied on their own. Run these with --only=73,74,75,76
  { dir: '73_crm_catalogue', tables: ['CrmSalesSettings', 'CrmRole', 'CrmTeamProfile', 'CrmTeamInvite', 'CrmUnit', 'CrmProductCategory', 'CrmProduct', 'CrmFile', 'CrmFileBlob'], columns: [] },
  { dir: '74_crm_sales', tables: ['CrmSale', 'CrmSaleItem', 'CrmPayment', 'CrmInvoice', 'CrmReceipt'], columns: [] },
  { dir: '75_crm_commissions', tables: ['CrmCommissionRule', 'CrmCommission'], columns: [] },
  { dir: '76_crm_portal', tables: ['CrmPortalInvite', 'CrmPortalAccess', 'CrmPortalMessage'], columns: [] },
  // Needs 73 to 76 first. Run it with --only=77
  { dir: '77_crm_sales_workflow', tables: ['CrmCreditNote', 'CrmCustomerNotice'], columns: [], extraColumns: ['CrmSalesSettings.terms', 'CrmSalesSettings.portalCatalogue', 'CrmSalesSettings.customerNotices', 'CrmSalesSettings.dueSoonDays', 'CrmSalesSettings.creditPrefix', 'CrmSalesSettings.nextCredit', 'CrmProduct.inPortal', 'CrmSale.credited', 'CrmInvoice.dueSoonAt', 'CrmInvoice.replacesId'] },
];
// --only=54,55 limits the run to migrations whose directory starts with one of those numbers.
const ONLY = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);

(async () => {
  const db = new PrismaClient();
  try {
    const [{ name }] = await db.$queryRawUnsafe('SELECT DATABASE() AS name');
    console.log(`Database: ${name}`);
    const tablesNow = async () => (await db.$queryRawUnsafe('SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE()')).map((r) => r.t || r.TABLE_NAME);
    const colsNow = async () => (await db.$queryRawUnsafe("SELECT column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'OutreachLead'")).map((r) => r.c || r.COLUMN_NAME);

    const pending = [];
    for (const m of MIGRATIONS) {
      if (ONLY.length && !ONLY.some((n) => m.dir.startsWith(n + '_'))) continue;
      const tables = await tablesNow();
      const cols = m.columns.length ? await colsNow() : [];
      const haveT = m.tables.filter((t) => tables.includes(t)).length;
      // `extraColumns` are 'Table.column' pairs on any table (migration 24 alters User and Payment); plain `columns` stay OutreachLead-only.
      const extra = m.extraColumns ?? [];
      const extraNow = extra.length ? (await db.$queryRawUnsafe("SELECT CONCAT(table_name, '.', column_name) AS c FROM information_schema.columns WHERE table_schema = DATABASE()")).map((r) => r.c || r.C) : [];
      // `indexes` are 'Table.index' pairs (migration 57 only adds an index, so there is no table or column to look for).
      const idx = m.indexes ?? [];
      const idxNow = idx.length ? (await db.$queryRawUnsafe("SELECT DISTINCT CONCAT(table_name, '.', index_name) AS c FROM information_schema.statistics WHERE table_schema = DATABASE()")).map((r) => r.c || r.C) : [];
      const haveC = m.columns.filter((c) => cols.includes(c)).length + extra.filter((c) => extraNow.includes(c)).length + idx.filter((c) => idxNow.includes(c)).length;
      const total = m.tables.length + m.columns.length + extra.length + idx.length;
      if (haveT + haveC === total) { console.log(`${m.dir}: already applied.`); continue; }
      if (haveT + haveC > 0) { console.error(`${m.dir}: partly applied (${haveT + haveC} of ${total} objects exist). Stopping so nothing is changed by guesswork.`); process.exit(1); }
      // Migration 6 builds on migration 5's tables.
      if (m.dir.startsWith('6_') && !(await tablesNow()).includes('OutreachLead')) { console.error('6_acquisition_pipeline needs migration 5 first.'); process.exit(1); }
      pending.push(m);
      // Dry-run the ordering: migration 5 must run before the check for 6 can see its tables, so apply as we go.
      if (!process.argv.includes('--yes')) {
        const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout });
        const what = [...m.tables.map((t) => `table ${t}`), ...m.columns.map((c) => `column OutreachLead.${c}`), ...(m.extraColumns ?? []).map((c) => `column ${c}`), ...(m.indexes ?? []).map((c) => `index ${c}`)].join(', ');
        const ans = await new Promise((r) => rl.question(`Apply ${m.dir} to '${name}' (adds ${what})? Type YES: `, r));
        rl.close();
        if (ans.trim() !== 'YES') { console.log('Cancelled.'); process.exit(1); }
      }
      const sql = fs.readFileSync(path.join(root, 'prisma/migrations', m.dir, 'migration.sql'), 'utf8');
      const statements = sql.split(/;\s*\n/).map((s) => s.replace(/^\s*--.*$/gm, '').trim()).filter(Boolean);
      for (const s of statements) { await db.$executeRawUnsafe(s); console.log('ok:', s.split('\n')[0].slice(0, 70)); }
      console.log(`${m.dir}: applied.`);
    }
    if (!pending.length) console.log('Nothing to do.');
  } finally { await db.$disconnect(); }
})().catch((e) => { console.error('FAILED:', e.message.split('\n').filter(Boolean).slice(-2).join(' ')); process.exit(1); });
