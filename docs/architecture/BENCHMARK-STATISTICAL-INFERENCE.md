# RyanAI benchmark statistical inference contract

**Status:** deterministic statistical utilities only. No model invocation, provider access, provider spend, data collection, or automatic promotion is part of this contract.

## Purpose

The existing benchmark subsystem validates deterministic scoring, provenance, repeatability, isolation and ZAR economics. This module adds bounded statistical summaries so benchmark reports can distinguish observed rates from uncertainty and avoid treating small samples as conclusive.

## Implemented methods

- **Wilson score interval:** confidence interval for a binomial success rate, including zero-success and all-success samples without the degenerate Wald interval.
- **Newcombe-Wilson difference interval:** interval for the difference between two independent proportions, using Wilson component intervals.
- **Pooled two-proportion z-test:** two-sided test of equal proportions. The p-value is withheld and the test marked blocked whenever any expected cell count is below five.
- **Ordinary least-squares regression:** descriptive slope, intercept, R-squared and residual standard error for finite numeric observations.

The implementation is dependency-free and deterministic. Tests use synthetic fixtures only.

## Interpretation and limitations

1. A confidence interval describes sampling uncertainty under the assumed sampling design; it does not correct dataset bias, leakage, confounding, or poor labels.
2. The two-proportion z-test assumes independent samples. It is not valid for paired/repeated observations or clustered data. Those designs require a separately specified method.
3. The expected-cell-count rule is a conservative guard for the normal approximation, not a universal proof that the test assumptions hold.
4. Regression reports association only. It does not establish causality, identify a causal treatment effect, or justify a model change.
5. P-values are not effect sizes, posterior probabilities, or probabilities that a hypothesis is true. Reports must retain sample sizes, raw counts, effect estimates and confidence intervals.
6. No method in this module assigns a PASS verdict, authorizes provider calls, changes model routing, promotes a model, or bypasses Gen-X/human review.

## Usage

```js
import {
  wilsonInterval,
  compareIndependentProportions,
  leastSquaresRegression
} from './scripts/benchmark-statistical-inference.mjs';

const candidateRate = wilsonInterval(80, 100);
const comparison = compareIndependentProportions(
  { successes: 80, trials: 100 },
  { successes: 60, trials: 100 }
);
const trend = leastSquaresRegression([
  { x: 1, y: 2.1 }, { x: 2, y: 3.9 }, { x: 3, y: 6.2 }
]);
```

The sample values above are illustrative synthetic data, not RyanAI benchmark results.

## Validation

Run:

```sh
node --test scripts/benchmark-statistical-inference.node-test.mjs
npm run test:benchmark:contracts
```

Passing these tests validates arithmetic and input contracts only. It is not model-performance evidence, benchmark-gate evidence, or production-readiness evidence.
