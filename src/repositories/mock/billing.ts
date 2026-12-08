import { mockBillingSnapshot } from '../../data/mock/billing.ts';
import type { BillingRepository } from '../types.ts';

export const mockBillingRepository = (now = new Date()): BillingRepository => ({ kind: 'mock', snapshot: async () => mockBillingSnapshot(now) });
