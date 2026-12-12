import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkInvariants, fromPrototype, sampleBook } from '../src';

describe('sampleBook', () => {
  it('rebuilds the prototype sample duka transaction for transaction', () => {
    const fx = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'sample.json'), 'utf8'));
    const want = fromPrototype(fx.state);
    const got = sampleBook('2026-11-27');
    const strip = (b: typeof got) =>
      b.tx
        .slice()
        .sort((x, y) => x.seq - y.seq)
        .map(({ id: _i, ts: _t, ...rest }) => rest);
    expect(strip(got)).toEqual(strip(want));
  });

  it('balances', () => {
    const inv = checkInvariants(sampleBook('2026-11-27'), '2026-11-01', '2026-11-27');
    expect([inv.trialBalanceDiff, inv.balanceSheetDiff, inv.cashFlowDiff]).toEqual([0, 0, 0]);
  });
});
