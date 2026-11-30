const SQRT_TWO = Math.SQRT2;

function assertCount(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`${name} must be a non-negative safe integer.`);
  }
}

function assertConfidenceLevel(value) {
  if (!Number.isFinite(value) || value <= 0 || value >= 1) {
    throw new RangeError('confidenceLevel must be strictly between 0 and 1.');
  }
}

// Peter J. Acklam's inverse-normal approximation for confidence critical values.
function inverseNormalCdf(p) {
  if (!(p > 0 && p < 1)) throw new RangeError('Normal quantile input must be between 0 and 1.');
  const a = [-3.969683028665376e+1, 2.209460984245205e+2, -2.759285104469687e+2,
    1.383577518672690e+2, -3.066479806614716e+1, 2.506628277459239];
  const b = [-5.447609879822406e+1, 1.615858368580409e+2, -1.556989798598866e+2,
    6.680131188771972e+1, -1.328068155288572e+1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838,
    -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const low = 0.02425;
  const high = 1 - low;
  if (p < low) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > high) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  const q = p - 0.5;
  const r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

// Numerical Recipes complementary-error-function approximation.
function erfc(x) {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const answer = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 +
    t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 +
    t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? answer : 2 - answer;
}

/** Wilson score interval for a binomial proportion, including p=0 and p=1. */
export function wilsonInterval(successes, trials, confidenceLevel = 0.95) {
  assertCount(successes, 'successes');
  assertCount(trials, 'trials');
  assertConfidenceLevel(confidenceLevel);
  if (trials < 1 || successes > trials) throw new RangeError('Require 0 <= successes <= trials and trials >= 1.');
  const estimate = successes / trials;
  const z = inverseNormalCdf(1 - (1 - confidenceLevel) / 2);
  const z2 = z * z;
  const denominator = 1 + z2 / trials;
  const center = (estimate + z2 / (2 * trials)) / denominator;
  const margin = z * Math.sqrt((estimate * (1 - estimate) / trials) + (z2 / (4 * trials * trials))) / denominator;
  return {
    method: 'wilson-score', successes, trials, estimate, confidenceLevel,
    lower: Math.max(0, center - margin), upper: Math.min(1, center + margin)
  };
}

/**
 * Compare two independent binomial proportions.
 * The interval uses Newcombe's hybrid Wilson method. The two-sided p-value
 * uses a pooled normal z-test and is withheld when any expected cell is < 5.
 * This is descriptive evidence only and never decides model promotion.
 */
export function compareIndependentProportions(candidate, baseline, confidenceLevel = 0.95) {
  if (!candidate || !baseline) throw new TypeError('Candidate and baseline counts are required.');
  const candidateInterval = wilsonInterval(candidate.successes, candidate.trials, confidenceLevel);
  const baselineInterval = wilsonInterval(baseline.successes, baseline.trials, confidenceLevel);
  const difference = candidateInterval.estimate - baselineInterval.estimate;
  const lower = difference - Math.sqrt(
    (candidateInterval.estimate - candidateInterval.lower) ** 2 +
    (baselineInterval.upper - baselineInterval.estimate) ** 2
  );
  const upper = difference + Math.sqrt(
    (candidateInterval.upper - candidateInterval.estimate) ** 2 +
    (baselineInterval.estimate - baselineInterval.lower) ** 2
  );
  const pooled = (candidate.successes + baseline.successes) / (candidate.trials + baseline.trials);
  const expected = [
    candidate.trials * pooled, candidate.trials * (1 - pooled),
    baseline.trials * pooled, baseline.trials * (1 - pooled)
  ];
  const enoughExpectedCounts = expected.every(value => value >= 5);
  let zStatistic = null;
  let pValue = null;
  if (enoughExpectedCounts) {
    const standardError = Math.sqrt(pooled * (1 - pooled) *
      (1 / candidate.trials + 1 / baseline.trials));
    zStatistic = standardError === 0 ? 0 : difference / standardError;
    pValue = standardError === 0 ? 1 : erfc(Math.abs(zStatistic) / SQRT_TWO);
  }
  return {
    method: 'newcombe-wilson-ci+pooled-two-proportion-z-test',
    confidenceLevel,
    candidate: candidateInterval,
    baseline: baselineInterval,
    difference,
    differenceInterval: { lower: Math.max(-1, lower), upper: Math.min(1, upper) },
    hypothesis: 'H0: candidate proportion equals baseline proportion; H1: proportions differ',
    zStatistic,
    pValue,
    testStatus: enoughExpectedCounts ? 'CALCULATED' : 'BLOCKED_SMALL_EXPECTED_COUNTS',
    expectedCellCounts: expected,
    interpretation: 'Descriptive statistical evidence only; no automatic acceptance, promotion, or causal claim.'
  };
}

/** Ordinary least-squares line with intercept; descriptive association only. */
export function leastSquaresRegression(observations) {
  if (!Array.isArray(observations) || observations.length < 3) {
    throw new RangeError('At least three observations are required.');
  }
  for (const [index, point] of observations.entries()) {
    if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) {
      throw new TypeError(`Observation ${index} must contain finite x and y values.`);
    }
  }
  const n = observations.length;
  const meanX = observations.reduce((sum, point) => sum + point.x, 0) / n;
  const meanY = observations.reduce((sum, point) => sum + point.y, 0) / n;
  const sxx = observations.reduce((sum, point) => sum + (point.x - meanX) ** 2, 0);
  if (sxx === 0) throw new RangeError('Regression requires variation in x.');
  const sxy = observations.reduce((sum, point) => sum + (point.x - meanX) * (point.y - meanY), 0);
  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;
  const residualSumSquares = observations.reduce((sum, point) =>
    sum + (point.y - (intercept + slope * point.x)) ** 2, 0);
  const totalSumSquares = observations.reduce((sum, point) => sum + (point.y - meanY) ** 2, 0);
  const residualStandardError = Math.sqrt(residualSumSquares / (n - 2));
  return {
    method: 'ordinary-least-squares-with-intercept',
    observations: n,
    intercept,
    slope,
    rSquared: totalSumSquares === 0 ? (residualSumSquares === 0 ? 1 : null) : 1 - residualSumSquares / totalSumSquares,
    residualStandardError,
    residualSumSquares,
    interpretation: 'Association only. Regression does not establish causation or justify model promotion.'
  };
}
