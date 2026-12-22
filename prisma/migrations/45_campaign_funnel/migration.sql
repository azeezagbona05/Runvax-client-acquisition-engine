-- Which receptionist(s) and follow-up sequence(s) belong to a campaign: { agentIds: string[], automationIds: string[] }. NULL = nothing attached.
ALTER TABLE `CampaignStudio` ADD COLUMN `funnel` JSON NULL;
