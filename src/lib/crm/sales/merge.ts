import type { Tx } from './sales';
/** Two records of the same person become one: their sales, files and portal messages follow. Documents keep the name they were made out to. */
export async function mergeSales(tx: Tx, orgId: string, keepId: string, dropId: string) {
  const from = { where: { orgId, contactId: dropId }, data: { contactId: keepId } };
  await tx.crmSale.updateMany(from); await tx.crmFile.updateMany(from); await tx.crmPortalMessage.updateMany(from); await tx.crmPortalAccess.updateMany(from); await tx.crmCustomerNotice.updateMany(from);
  // An invitation was sent to one of the two addresses for one of the two records: it stops working rather than opening more than was meant.
  await tx.crmPortalInvite.updateMany({ where: { orgId, contactId: dropId, status: 'pending' }, data: { status: 'revoked', liveKey: null } });
  await tx.crmPortalInvite.updateMany({ where: { orgId, contactId: dropId }, data: { contactId: keepId } });
}
