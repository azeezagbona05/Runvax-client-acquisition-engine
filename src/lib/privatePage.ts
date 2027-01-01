/** Pages opened by a customer of one of our customers, or from an emailed invitation: no RUNVAX menu, no visit tracking, no promotions. */
export const privatePage = (path: string | null | undefined) => !!path && ['/portal', '/join'].some((p) => path === p || path.startsWith(`${p}/`));
