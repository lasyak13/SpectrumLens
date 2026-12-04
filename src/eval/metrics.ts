// Detection metrics. Rates are null (not 0) when they are undefined:
// Pd needs at least one occupied channel, Pfa needs at least one idle channel.

export interface Rate {
  value: number | null;
  hits: number;
  trials: number;
  ci95: [number, number] | null;
}

/** Wilson score interval: well-behaved even for 0/n and n/n. */
export function wilson(hits: number, n: number, z = 1.959964): [number, number] | null {
  if (n === 0) return null;
  const p = hits / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

export function rate(hits: number, trials: number): Rate {
  return { value: trials ? hits / trials : null, hits, trials, ci95: wilson(hits, trials) };
}

export interface Confusion {
  tp: number;
  fn: number;
  fp: number;
  tn: number;
}

export function confusion(pred: boolean[], truth: boolean[]): Confusion {
  if (pred.length !== truth.length) throw new Error(`confusion: ${pred.length} predictions vs ${truth.length} labels`);
  const c = { tp: 0, fn: 0, fp: 0, tn: 0 };
  for (let k = 0; k < truth.length; k++) {
    if (truth[k]) pred[k] ? c.tp++ : c.fn++;
    else pred[k] ? c.fp++ : c.tn++;
  }
  return c;
}

export function pdPfa(c: Confusion): { pd: Rate; pfa: Rate } {
  return { pd: rate(c.tp, c.tp + c.fn), pfa: rate(c.fp, c.fp + c.tn) };
}

/** Area under the ROC curve (Mann-Whitney U, ties count one half). Null if a class is empty. */
export function auc(scores: number[], truth: boolean[]): number | null {
  const idx = scores.map((s, k) => k).sort((a, b) => scores[a] - scores[b]);
  let nPos = 0;
  for (const t of truth) if (t) nPos++;
  const nNeg = truth.length - nPos;
  if (nPos === 0 || nNeg === 0) return null;
  // Average ranks with ties.
  const ranks = new Float64Array(scores.length);
  for (let a = 0; a < idx.length; ) {
    let b = a;
    while (b + 1 < idx.length && scores[idx[b + 1]] === scores[idx[a]]) b++;
    const r = (a + b) / 2 + 1;
    for (let k = a; k <= b; k++) ranks[idx[k]] = r;
    a = b + 1;
  }
  let rankSum = 0;
  for (let k = 0; k < truth.length; k++) if (truth[k]) rankSum += ranks[k];
  return (rankSum - (nPos * (nPos + 1)) / 2) / (nPos * nNeg);
}
