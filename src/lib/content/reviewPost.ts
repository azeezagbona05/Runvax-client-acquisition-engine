import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditOrg } from '@/lib/org/audit';
import { orgAgent } from './mode';
import { loadContext } from './context';
import { reviewArticle, type QualityReport } from './review';

/** The quality review of a stored article, without saving the verdict. Deterministic: no AI, no cost. */
export async function checkPost(orgId: string, id: string): Promise<QualityReport | null> {
  const p = await prisma.blogPost.findFirst({ where: { id, orgId } }); if (!p) return null;
  const agent = await orgAgent(orgId); const opp = await prisma.contentOpportunity.findFirst({ where: { orgId, postId: p.id }, select: { topic: true, keyword: true, brief: true } });
  const ctx = agent ? await loadContext(agent, orgId, `${opp?.topic ?? p.title} ${opp?.keyword ?? p.primaryKeyword ?? ''}`) : null;
  const facts = ((opp?.brief as { facts?: string[] } | null)?.facts ?? []).join('\n');
  return reviewArticle(
    { title: p.title, excerpt: p.excerpt, contentHtml: p.contentHtml, seoTitle: p.seoTitle, metaDescription: p.metaDescription, primaryKeyword: p.primaryKeyword, featuredImageUrl: p.featuredImageUrl, featuredImageAlt: p.featuredImageAlt, source: p.source },
    { businessName: ctx?.cfg.business.name ?? '', about: ctx?.cfg.business.about ?? '', keywords: ctx?.cfg.keywords ?? [], topic: opp?.topic ?? p.title, sourceText: [ctx?.sourceText ?? '', facts].join('\n'), existing: (ctx?.existing ?? []).filter((e) => e.id !== p.id), pages: ctx?.pages ?? [], siteHosts: ctx?.siteHosts ?? [] },
    { revisions: Number((p.qualityReport as { revisions?: number } | null)?.revisions) || 0 },
  );
}

/** Re-runs the review and saves the verdict, which is what autopilot goes by. */
export async function reviewPost(orgId: string, id: string, actorId: string | null): Promise<QualityReport | null> {
  const report = await checkPost(orgId, id); if (!report) return null;
  await prisma.blogPost.update({ where: { id }, data: { qualityReport: report as unknown as Prisma.InputJsonValue } });
  await auditOrg(prisma, { orgId, actorType: actorId ? 'user' : 'system', actorId, action: 'content.post.review', targetType: 'blog_post', targetId: id, meta: { passed: report.passed, score: report.score } });
  return report;
}
