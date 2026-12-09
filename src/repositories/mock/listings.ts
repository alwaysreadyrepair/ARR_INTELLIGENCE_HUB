/* Mock listings repository: a synthetic snapshot, rebuilt once per calendar day. */
import { buildMockListingsSnapshot } from '../../data/mock/listings.ts';
import type { ListingsRepository } from '../types.ts';

let cached: { day: string; repo: ListingsRepository } | null = null;
export function mockListingsRepository(now = new Date()): ListingsRepository {
  const day = now.toISOString().slice(0, 10);
  if (!cached || cached.day !== day) {
    const snapshot = buildMockListingsSnapshot(now);
    cached = { day, repo: { kind: 'mock', snapshot: async () => snapshot } };
  }
  return cached.repo;
}
