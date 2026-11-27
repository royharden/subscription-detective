import { z } from 'zod';
import type { MerchantResult } from './analysis';

/** Browser key for the last analysis. Legacy keys remain for drafts and older builds. */
export const SESSION_KEY = 'sd_session_v1';

export interface SessionStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface StoredSession {
  version: 1;
  savedAt: string;
  fileName: string;
  isSample: boolean;
  jevMode: 'live' | 'replay' | 'heuristic';
  rowCount: number;
  dateFrom: string | null;
  dateTo: string | null;
  results: MerchantResult[];
}

const storedSessionSchema = z.object({
  version: z.literal(1),
  savedAt: z.string().min(1),
  fileName: z.string().min(1),
  isSample: z.boolean(),
  jevMode: z.enum(['live', 'replay', 'heuristic']),
  rowCount: z.number().int().nonnegative(),
  dateFrom: z.string().nullable(),
  dateTo: z.string().nullable(),
  results: z.array(
    z
      .object({
        group: z
          .object({
            key: z.string(),
            displayName: z.string(),
            charges: z.array(z.unknown()),
          })
          .passthrough(),
        status: z.enum(['subscription', 'maybe', 'not_subscription']),
        statusSource: z.enum(['jev', 'heuristic', 'user', 'replay']),
        noul: z.number(),
        confidence: z.number(),
        monthlyCents: z.number().nullable(),
        questionId: z.string(),
        stats: z.object({ cadence: z.string() }).passthrough(),
        priceHike: z.unknown(),
        trial: z.unknown(),
        renewal: z.string().nullable(),
        rawJev: z.unknown(),
      })
      .passthrough(),
  ),
});

export function saveSession(store: SessionStore, session: StoredSession): void {
  const parsed = storedSessionSchema.parse(session);
  store.setItem(SESSION_KEY, JSON.stringify(parsed));
}

export function loadSession(store: SessionStore): StoredSession | null {
  const raw = store.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    const parsed = storedSessionSchema.parse(JSON.parse(raw));
    return parsed as unknown as StoredSession;
  } catch {
    return null;
  }
}

export function clearSession(store: SessionStore): void {
  store.removeItem(SESSION_KEY);
  store.removeItem('sd_results');
  store.removeItem('sd_drafts');
}
