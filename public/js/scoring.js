// Rating scale and score calculation for the yearly evaluation.
export const SCALE = [
  { v: 5, label: '5 – Outstanding' },
  { v: 4, label: '4 – Exceeds expectations' },
  { v: 3, label: '3 – Meets expectations' },
  { v: 2, label: '2 – Needs improvement' },
  { v: 1, label: '1 – Unsatisfactory' }
];

export const GRADES = [
  { min: 90, grade: 'A', label: 'Excellent' },
  { min: 80, grade: 'B', label: 'Very good' },
  { min: 70, grade: 'C', label: 'Good' },
  { min: 60, grade: 'D', label: 'Fair' },
  { min: 0, grade: 'E', label: 'Needs improvement' }
];

export function gradeFor(total) {
  if (total == null || isNaN(total)) return null;
  return GRADES.find(g => total >= g.min);
}

// Suggest a 1-5 KPI score from actual vs target.
export function suggestKpiScore(actual, target, higherIsBetter = true) {
  const a = parseFloat(actual), t = parseFloat(target);
  if (isNaN(a) || isNaN(t) || t === 0) return null;
  const r = higherIsBetter ? a / t : (a === 0 ? 2 : t / a);
  if (r >= 1.1) return 5;
  if (r >= 1.0) return 4;
  if (r >= 0.9) return 3;
  if (r >= 0.75) return 2;
  return 1;
}

// ---- Monthly KPI → yearly total
export const AGG = { avg: 'Average of months', sum: 'Total of months', last: 'Latest month' };
// Default: counts (hours, cases, days…) are added up; rates and scores are averaged.
export const defaultAgg = k => k.agg || (/hour|case|count|time|day|session|event|activit/i.test(k.unit || '') ? 'sum' : 'avg');

// months: monthly KPI docs. Only submitted/approved months count. Returns { value, count } or null.
export function aggregateMonthly(kpi, months) {
  if (kpi.monthly === false) return null; // not reported monthly
  const vals = months.filter(m => ['submitted', 'approved'].includes(m.status))
    .sort((a, b) => a.period - b.period)
    .map(m => parseFloat(m.actuals?.[kpi.id])).filter(v => !isNaN(v));
  if (!vals.length) return null;
  const agg = defaultAgg(kpi);
  const v = agg === 'sum' ? vals.reduce((s, x) => s + x, 0) : agg === 'last' ? vals[vals.length - 1] : vals.reduce((s, x) => s + x, 0) / vals.length;
  return { value: Math.round(v * 100) / 100, count: vals.length, agg };
}

// part: object with kpiScores {id: n} and competencies {id: n}
export function computeScores(ev, part) {
  const kpis = ev.kpis || [];
  const comps = ev.competencies || [];
  const ks = part?.kpiScores || {}, cs = part?.competencies || {};

  let wSum = 0, wScore = 0, kpiDone = 0;
  for (const k of kpis) {
    const w = Number(k.weight) || 0;
    wSum += w;
    const s = Number(ks[k.id]);
    if (s) { wScore += w * s / 5; kpiDone++; }
  }
  const kpiPct = wSum ? (wScore / wSum) * 100 : null;

  let cSum = 0, compDone = 0;
  for (const c of comps) {
    const s = Number(cs[c.id]);
    if (s) { cSum += s; compDone++; }
  }
  const compPct = comps.length ? (cSum / (comps.length * 5)) * 100 : null;

  const kw = Number(ev.kpiWeight ?? 60), cw = Number(ev.competencyWeight ?? 40);
  let total = null;
  if (kpiPct != null && compPct != null) total = (kpiPct * kw + compPct * cw) / (kw + cw || 1);
  else if (kpiPct != null) total = kpiPct;
  else if (compPct != null) total = compPct;

  const complete = kpiDone === kpis.length && compDone === comps.length;
  const round = x => x == null ? null : Math.round(x * 10) / 10;
  const g = gradeFor(total);
  return {
    kpi: round(kpiPct), competency: round(compPct), total: round(total),
    grade: g?.grade ?? null, gradeLabel: g?.label ?? null, complete
  };
}
