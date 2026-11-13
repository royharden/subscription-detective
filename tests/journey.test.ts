import { readFileSync, writeFileSync, mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyzeMerchants, computeTotals, questionId } from '../src/lib/analysis';
import { groupMerchants, isCandidateMerchant, parseCsv, toCandidateSummary } from '../src/lib/csv';
import { createHash } from '../src/lib/hash';
import { clearSession, loadSession, saveSession, type SessionStore } from '../src/lib/localSession';
import recordedFixtureRaw from '../src/lib/recorded-jev.json';
import { recordedJevSchema } from '../src/lib/recordedJev';
import { draftCancellation, runDetection } from '../src/lib/supabaseClient';

const samplePath = join(import.meta.dirname, '..', 'public', 'sample', 'transactions-sample.csv');

function fileStore(file: string): SessionStore {
  const read = (): Record<string, string> => {
    if (!existsSync(file)) return {};
    return JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>;
  };
  return {
    getItem(key) {
      return read()[key] ?? null;
    },
    setItem(key, value) {
      const all = read();
      all[key] = value;
      writeFileSync(file, JSON.stringify(all));
    },
    removeItem(key) {
      const all = read();
      delete all[key];
      writeFileSync(file, JSON.stringify(all));
    },
  };
}

describe('sample statement journey', () => {
  it('classifies the recorded sample and restores that analysis after a new store is opened', async () => {
    const text = readFileSync(samplePath, 'utf8');
    const mapping = { date: 'Date', description: 'Description', amount: 'Amount', debit: null, credit: null };
    const parsed = parseCsv(text, mapping, 'mdy', 'negative-is-debit');
    expect(parsed.rowCount).toBeGreaterThan(0);

    const groups = groupMerchants(parsed.rows, parsed.signConvention);
    const candidates = groups.filter((group) => isCandidateMerchant(group).isCandidate).map(toCandidateSummary);
    const summariesHash = createHash(JSON.stringify(candidates));
    const fixture = recordedJevSchema.parse(recordedFixtureRaw);
    const outcome = await runDetection(candidates, fixture, summariesHash, true);
    expect(outcome.result?.mode).toBe('replay');

    const idMap = new Map<string, string>();
    candidates.forEach((candidate, index) => idMap.set(questionId(index), candidate.key));
    const analyzed = analyzeMerchants(groups, outcome.result?.answers_by_merchant ?? {}, idMap, 'replay');
    const totals = computeTotals(analyzed);
    const subscription = analyzed.find((row) => row.status === 'subscription' && row.monthlyCents !== null);
    expect(subscription).toBeDefined();
    expect(totals.subscriptionCount).toBeGreaterThan(0);
    expect(totals.monthlyTotalCents).toBeGreaterThan(0);
    expect(totals.annualTotalCents).toBe(totals.monthlyTotalCents * 12);

    const draft = await draftCancellation({
      merchant: subscription!.group.displayName,
      priceCents: subscription!.monthlyCents!,
      cadence: subscription!.stats.cadence,
      lastChargeDate: parsed.dateTo ?? subscription!.group.displayName,
      tone: 'polite',
    });
    expect(draft.mode).toBe('mock');
    expect(draft.subject).toContain(subscription!.group.displayName);
    expect(draft.body.length).toBeGreaterThan(0);

    const dir = mkdtempSync(join(tmpdir(), 'sd-session-'));
    const file = join(dir, 'session-store.json');
    const session = {
      version: 1 as const,
      savedAt: '2026-11-13T00:00:00.000Z',
      fileName: 'transactions-sample.csv',
      isSample: true,
      jevMode: 'replay' as const,
      rowCount: parsed.rowCount,
      dateFrom: parsed.dateFrom,
      dateTo: parsed.dateTo,
      results: analyzed,
    };
    saveSession(fileStore(file), session);

    const restored = loadSession(fileStore(file));
    expect(restored).not.toBeNull();
    expect(restored?.results.map((row) => [row.group.displayName, row.status, row.monthlyCents])).toEqual(
      analyzed.map((row) => [row.group.displayName, row.status, row.monthlyCents]),
    );
    expect(restored?.rowCount).toBe(parsed.rowCount);
    const restoredTotals = computeTotals(restored?.results ?? []);
    expect(restoredTotals.monthlyTotalCents).toBe(totals.monthlyTotalCents);
    expect(restoredTotals.annualTotalCents).toBe(totals.annualTotalCents);

    clearSession(fileStore(file));
    expect(loadSession(fileStore(file))).toBeNull();
    rmSync(dir, { recursive: true, force: true });
  });
});
