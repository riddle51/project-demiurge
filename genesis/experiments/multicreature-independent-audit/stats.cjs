// Exact small-sample statistics, Wilson confidence intervals, power disclosure (MDE),
// and cross-layout transfer analysis with explicit 3% practical noise floor.
// Provenance (per AGENTS.md):
// - Original offline statistical helper for independent multi-Creature audit;
//   zero external dependencies, zero API calls.
"use strict";

const MIN_PRACTICAL_DELTA = 0.03;

const logFactCache = [0];
function logFactorial(n) {
  if (n < 0) throw new Error("Negative factorial");
  while (logFactCache.length <= n) {
    const i = logFactCache.length;
    logFactCache.push(logFactCache[i - 1] + Math.log(i));
  }
  return logFactCache[n];
}

function logChoose(n, k) {
  if (k < 0 || k > n) return -Infinity;
  return logFactorial(n) - logFactorial(k) - logFactorial(n - k);
}

function round6(v) {
  return Math.round(v * 1e6) / 1e6;
}

function wilsonCI(k, n, z = 1.959963984540054) {
  if (n <= 0) return { k, n, rate: 0, low: 0, high: 0 };
  const p = k / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / denom;
  return {
    k,
    n,
    rate: round6(p),
    low: round6(Math.max(0, center - margin)),
    high: round6(Math.min(1, center + margin)),
  };
}

function exactBinomialTwoSided(k, n, p0 = 0.5) {
  if (n <= 0) return 1;
  if (p0 <= 0) return k === 0 ? 1 : 0;
  if (p0 >= 1) return k === n ? 1 : 0;
  const logP = Math.log(p0);
  const logQ = Math.log(1 - p0);
  const pmf = (i) => Math.exp(logChoose(n, i) + i * logP + (n - i) * logQ);
  const pObs = pmf(k);
  let sum = 0;
  for (let i = 0; i <= n; i++) {
    const p = pmf(i);
    if (p <= pObs + 1e-12) sum += p;
  }
  return round6(Math.min(1, sum));
}

function exactMcNemar(n01, n10) {
  const discordant = n01 + n10;
  if (discordant === 0) return { n01, n10, discordant: 0, pValue: 1 };
  return {
    n01,
    n10,
    discordant,
    pValue: exactBinomialTwoSided(n01, discordant, 0.5),
  };
}

function fisherExact2x2(a, b, c, d) {
  const r1 = a + b;
  const r2 = c + d;
  const c1 = a + c;
  const n = r1 + r2;
  if (n <= 0) return 1;
  const logDenom = logChoose(n, c1);
  const hyper = (x) => {
    const y = r1 - x;
    const w = c1 - x;
    const z = r2 - w;
    if (x < 0 || y < 0 || w < 0 || z < 0) return 0;
    return Math.exp(logChoose(r1, x) + logChoose(r2, w) - logDenom);
  };
  const xMin = Math.max(0, c1 - r2);
  const xMax = Math.min(r1, c1);
  const pObs = hyper(a);
  let sum = 0;
  for (let x = xMin; x <= xMax; x++) {
    const p = hyper(x);
    if (p <= pObs + 1e-12) sum += p;
  }
  return round6(Math.min(1, sum));
}

// Smallest drop (or gain) from baselineRate detectable at two-sided p < alpha
// under Fisher's exact test with nPerGroup observations in each arm.
function minDetectableDelta(nPerGroup, baselineRate = 0.5, alpha = 0.05) {
  if (nPerGroup <= 0) return null;
  const a = Math.round(nPerGroup * baselineRate);
  const b = nPerGroup - a;
  let best = null;
  for (let c = 0; c <= nPerGroup; c++) {
    const p = fisherExact2x2(a, b, c, nPerGroup - c);
    if (p < alpha) {
      const delta = Math.abs(c / nPerGroup - a / nPerGroup);
      if (best === null || delta < best.delta) {
        best = {
          delta: round6(delta),
          baseline_k: a,
          comparison_k: c,
          n_per_group: nPerGroup,
          fisher_p: p,
        };
      }
    }
  }
  return best;
}

function analyzeCrossLayoutTransfer(
  layoutAuditResults,
  { anchorLayoutId = null, minPracticalDelta = MIN_PRACTICAL_DELTA } = {}
) {
  if (!Array.isArray(layoutAuditResults) || layoutAuditResults.length === 0) {
    return {
      layout_count: 0,
      anchor_layout_id: null,
      transfer_status: "no_transfer_layouts",
      min_practical_delta: minPracticalDelta,
    };
  }
  const effectiveAnchorId = anchorLayoutId || layoutAuditResults[0].layout_id;
  const perLayout = layoutAuditResults.map((r) => {
    const total = r.creature_total ?? (r.creatures ? r.creatures.length : 0);
    const passed =
      r.creature_passes ??
      (r.creatures ? r.creatures.filter((c) => c.lifecycle_passed).length : 0);
    return {
      layout_id: r.layout_id,
      is_anchor: r.layout_id === effectiveAnchorId,
      creature_passes: passed,
      creature_total: total,
      creature_rate: total > 0 ? round6(passed / total) : 0,
      all_three_passed: total > 0 && passed === total,
    };
  });

  const anchorRows = perLayout.filter((x) => x.is_anchor);
  const transferRows = perLayout.filter((x) => !x.is_anchor);

  const sumK = (rows) => rows.reduce((s, x) => s + x.creature_passes, 0);
  const sumN = (rows) => rows.reduce((s, x) => s + x.creature_total, 0);

  const anchorK = sumK(anchorRows);
  const anchorN = sumN(anchorRows);
  const transferK = sumK(transferRows);
  const transferN = sumN(transferRows);
  const totalK = anchorK + transferK;
  const totalN = anchorN + transferN;
  const episodesPassed = perLayout.filter((x) => x.all_three_passed).length;

  const anchorCI = wilsonCI(anchorK, anchorN);
  const transferCI = wilsonCI(transferK, transferN);
  const overallCI = wilsonCI(totalK, totalN);
  const overallEpisodeCI = wilsonCI(episodesPassed, perLayout.length);

  const rates = perLayout.map((x) => x.creature_rate);
  const minRate = Math.min(...rates);
  const maxRate = Math.max(...rates);
  const layoutSpread = round6(maxRate - minRate);

  const hasTransfer = transferRows.length > 0 && transferN > 0;
  const transferDelta = hasTransfer ? round6(transferCI.rate - anchorCI.rate) : 0;
  const withinNoiseFloor = hasTransfer && Math.abs(transferDelta) < minPracticalDelta;
  const fisherP = hasTransfer
    ? fisherExact2x2(anchorK, anchorN - anchorK, transferK, transferN - transferK)
    : 1;

  let transferStatus = "no_transfer_layouts";
  if (hasTransfer) {
    if (transferK === transferN && anchorK === anchorN) {
      transferStatus = "pass";
    } else if (transferDelta <= -minPracticalDelta && transferK < transferN) {
      transferStatus = "collapse";
    } else if (Math.abs(transferDelta) < minPracticalDelta && transferK < transferN) {
      transferStatus = "within_noise_floor_no_optimization";
    } else if (transferK === transferN) {
      transferStatus = "pass";
    } else {
      transferStatus = "partial_degradation";
    }
  }

  return {
    layout_count: perLayout.length,
    anchor_layout_id: effectiveAnchorId,
    min_practical_delta: minPracticalDelta,
    per_layout: perLayout,
    anchor_creature_ci: anchorCI,
    transfer_creature_ci: transferCI,
    overall_creature_ci: overallCI,
    overall_episode_ci: overallEpisodeCI,
    transfer_delta: transferDelta,
    fisher_p_anchor_vs_transfer: fisherP,
    min_layout_creature_rate: round6(minRate),
    max_layout_creature_rate: round6(maxRate),
    layout_spread: layoutSpread,
    within_noise_floor: withinNoiseFloor,
    transfer_status: transferStatus,
    mde_creature_level: hasTransfer
      ? minDetectableDelta(Math.min(anchorN, transferN), anchorCI.rate || 1, 0.05)
      : null,
  };
}

module.exports = {
  MIN_PRACTICAL_DELTA,
  wilsonCI,
  exactBinomialTwoSided,
  exactMcNemar,
  fisherExact2x2,
  minDetectableDelta,
  analyzeCrossLayoutTransfer,
};
