/* Sample data for the LOCAL database only. Does nothing if it has already run. */
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');

const url = process.env.DATABASE_URL || '';
if (!/^mysql:\/\/root@127\.0\.0\.1:\d+\/runvax_local$/.test(url)) { console.error('Refusing to seed: DATABASE_URL is not the local sample database.'); process.exit(1); }

const EMAIL = 'demo@runvax.test', PASSWORD = 'local-demo-1234';
const db = new PrismaClient();
const at = (days, hour = 10) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(hour, 0, 0, 0); return d; };
const login = () => console.log(`\nSign in at http://localhost:3000 with  ${EMAIL}  /  ${PASSWORD}\n`);

// `db push` creates tables but runs no migration data, so the launch billing plans are added here.
const PLANS = [['starter', 'Starter', 2900000, 1, 'pro'], ['growth', 'Growth', 7900000, 2, 'pro'], ['business', 'Business', 19900000, 5, 'agency'], ['enterprise', 'Enterprise', null, 10, 'agency']];

(async () => {
  for (const [i, [code, name, priceMonthlyKobo, maxOrganizations, appPlan]] of PLANS.entries()) await db.billingPlan.upsert({ where: { code }, update: {}, create: { code, name, priceMonthlyKobo, priceAnnualKobo: priceMonthlyKobo && priceMonthlyKobo * 10, maxOrganizations, appPlan, isEnterprise: code === 'enterprise', isRecommended: code === 'growth', sortOrder: i + 1 } });
  if (await db.user.findUnique({ where: { email: EMAIL } })) return login();
  await db.$transaction(async (tx) => {
    const user = await tx.user.create({ data: { email: EMAIL, name: 'Demo Owner', password: await bcrypt.hash(PASSWORD, 10), emailVerified: new Date(), termsAcceptedAt: new Date() } });
    const org = await tx.organization.create({ data: { name: 'Sample Dental Studio', slug: 'sample-dental', kind: 'personal', legacyOwnerUserId: user.id, createdById: user.id } });
    const orgId = org.id;
    await tx.membership.create({ data: { orgId, userId: user.id, role: 'owner', status: 'active' } });

    const people = ['Ada Okafor', 'Ben Carter', 'Chidi Nwosu', 'Dana Lee', 'Efe Balogun', 'Fatima Sani', 'George Hart', 'Halima Yusuf', 'Ife Adeyemi', 'Jon Price', 'Kemi Ojo', 'Liam Byrne'];
    const sources = ['ai_receptionist', 'website_form', 'manual', 'campaign', 'referral'];
    const statuses = ['new', 'new', 'contacted', 'qualified', 'converted', 'lost'];
    const contacts = [], leads = [];
    for (let i = 0; i < people.length; i++) {
      const email = `${people[i].split(' ')[0].toLowerCase()}@example.test`, phone = `+23480000000${String(i).padStart(2, '0')}`;
      const status = statuses[i % statuses.length], created = at(-i * 2);
      const c = await tx.crmContact.create({ data: { orgId, name: people[i], email, emailNorm: email, phone, phoneNorm: phone.slice(1), source: sources[i % 5], status: status === 'converted' ? 'customer' : 'lead', convertedAt: status === 'converted' ? created : null, tags: i % 3 === 0 ? ['vip'] : [], assigneeId: i % 2 ? user.id : null, createdAt: created, lastInteractionAt: created } });
      const l = await tx.crmLead.create({ data: { orgId, contactId: c.id, source: sources[i % 5], status, service: i % 2 ? 'Teeth whitening' : 'Check-up', qualification: ['hot', 'warm', 'cold', 'unknown'][i % 4], priority: i % 4 === 0 ? 'high' : 'normal', assigneeId: c.assigneeId, convertedAt: c.convertedAt, createdAt: created, lastInteractionAt: created } });
      await tx.crmInteraction.create({ data: { orgId, contactId: c.id, leadId: l.id, kind: 'system', summary: `New enquiry: ${l.service}`, occurredAt: created } });
      contacts.push(c); leads.push(l);
    }

    for (const [name, industry, who] of [['Brightline Logistics', 'Logistics', 0], ['Harbour School', 'Education', 3]]) {
      const co = await tx.crmCompany.create({ data: { orgId, name, nameNorm: name.toLowerCase(), industry, assigneeId: user.id, createdById: user.id } });
      await tx.crmContactCompany.create({ data: { contactId: contacts[who].id, companyId: co.id, role: 'Manager' } });
    }

    for (const [i, title, due, priority] of [[0, 'Call about the quote', -1, 'high'], [2, 'Send price list', 0, 'normal'], [3, 'Confirm appointment', 1, 'normal'], [5, 'Follow up after visit', 4, 'low']]) {
      await tx.crmContactTask.create({ data: { orgId, contactId: contacts[i].id, title, dueAt: at(due, 15), priority, assigneeId: user.id, createdById: user.id } });
    }

    const services = [];
    for (const [name, durationMin] of [['Check-up', 30], ['Teeth whitening', 60]]) services.push(await tx.crmService.create({ data: { orgId, name, durationMin } }));
    const staff = await tx.crmStaff.create({ data: { orgId, name: 'Dr Obi', active: true, userId: user.id, rules: { create: [1, 2, 3, 4, 5].map((weekday) => ({ orgId, kind: 'hours', weekday, startMin: 540, endMin: 1020 })) }, services: { create: services.map((s) => ({ serviceId: s.id })) } } });
    for (const [i, day, hour, status] of [[0, -6, 10, 'completed'], [1, -3, 11, 'no_show'], [2, -2, 14, 'cancelled'], [3, 1, 9, 'confirmed'], [4, 1, 13, 'pending_confirmation'], [5, 3, 10, 'confirmed']]) {
      const startsAt = at(day, hour), s = services[i % 2];
      await tx.crmAppointment.create({ data: { orgId, contactId: contacts[i].id, staffId: staff.id, serviceId: s.id, serviceName: s.name, status, startsAt, endsAt: new Date(startsAt.getTime() + s.durationMin * 60000), source: i % 2 ? 'ai_receptionist' : 'manual', createdAt: at(Math.min(day, 0) - 1) } });
    }

    for (let i = 0; i < 3; i++) await tx.crmConversation.create({ data: { orgId, chatId: `sample-${i}`, agentId: 'sample', agentName: 'Receptionist', channel: 'web', contactId: contacts[i].id, createdAt: at(-i), handoffAt: i === 0 ? at(0, 8) : null } });

    const pipeline = await tx.crmPipeline.create({ data: { orgId, name: 'Sales', currency: 'USD', position: 0 } });
    const stages = {};
    for (const [position, [name, kind]] of [['New', 'open'], ['Contacted', 'open'], ['Proposal', 'open'], ['Negotiation', 'open'], ['Won', 'won'], ['Lost', 'lost']].entries()) stages[name] = await tx.crmStage.create({ data: { orgId, pipelineId: pipeline.id, name, kind, position } });
    for (const [i, title, value, stage] of [[0, 'Whitening package', 450, 'New'], [2, 'Family plan', 1200, 'Proposal'], [3, 'School screening day', 3000, 'Negotiation'], [4, 'Implant treatment', 2500, 'Won'], [5, 'Braces consultation', 900, 'Lost']]) {
      const s = stages[stage];
      await tx.crmOpportunity.create({ data: { orgId, pipelineId: pipeline.id, stageId: s.id, contactId: contacts[i].id, leadId: leads[i].id, title, value, status: s.kind, closedAt: s.kind === 'open' ? null : at(-1), assigneeId: user.id, createdById: user.id, source: sources[i % 5], expectedCloseAt: at(14) } });
    }

    const campaign = await tx.outreachCampaign.create({ data: { userId: user.id, orgId, name: 'Spring check-ups', subject: 'Due for a check-up?', body: 'Sample message.' } });
    const outcomes = [{ status: 'sent', sentAt: at(-4), openedAt: at(-4), clickedAt: at(-3), repliedAt: at(-3) }, { status: 'sent', sentAt: at(-4), openedAt: at(-2) }, { status: 'sent', sentAt: at(-4) }, { status: 'failed', sentAt: at(-4), error: 'Bounced: no such mailbox' }, { status: 'queued' }];
    // A campaign left as a draft: nothing picks it up to send.
    for (const [i, x] of outcomes.entries()) await tx.outreachLead.create({ data: { campaignId: campaign.id, userId: user.id, orgId, email: contacts[i].email, name: contacts[i].name, token: `sample-${campaign.id}-${i}`, ...x } });
  }, { timeout: 60000 });
  console.log('Sample data added.');
  login();
})().catch((e) => { console.error(e.message); process.exit(1); }).finally(() => db.$disconnect());
