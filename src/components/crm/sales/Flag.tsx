'use client';
import { createContext, useContext, type ReactNode } from 'react';
const On = createContext(false);
/** Whether products, sales, invoices and the customer portal are switched on. The layout asks the server; older screens leave those parts out when they are not. */
export const SalesFlag = ({ on, children }: { on: boolean; children: ReactNode }) => <On.Provider value={on}>{children}</On.Provider>;
export const useSalesOn = () => useContext(On);
