import test from 'node:test';
import assert from 'node:assert/strict';
import {
  wilsonInterval,
  compareIndependentProportions,
  leastSquaresRegression
} from './benchmark-statistical-inference.mjs';

test('Wilson interval remains bounded and informative at proportion boundaries', () => {
  const zero = wilsonInterval(0, 20);
  const full = wilsonInterval(20, 20);
  assert.equal(zero.lower, 0);
  assert.ok(zero.upper > 0 && zero.upper < 1);
  assert.equal(full.upper, 1);
  assert.ok(full.lower > 0 && full.lower < 1);
});

test('Wilson interval returns the expected 95% interval for five of ten', () => {
  const result = wilsonInterval(5, 10);
  assert.ok(Math.abs(result.lower - 0.2366) < 0.001);
  assert.ok(Math.abs(result.upper - 0.7634) < 0.001);
  assert.equal(result.method, 'wilson-score');
});

test('independent proportion comparison reports difference, Newcombe interval and p-value', () => {
  const result = compareIndependentProportions(
    { successes: 80, trials: 100 },
    { successes: 60, trials: 100 }
  );
  assert.ok(Math.abs(result.difference - 0.2) < 1e-12);
  assert.ok(result.differenceInterval.lower < result.difference);
  assert.ok(result.differenceInterval.upper > result.difference);
  assert.equal(result.testStatus, 'CALCULATED');
  assert.ok(result.pValue > 0 && result.pValue < 0.01);
  assert.match(result.interpretation, /no automatic acceptance/);
});

test('small expected cell counts withhold asymptotic hypothesis test', () => {
  const result = compareIndependentProportions(
    { successes: 2, trials: 8 },
    { successes: 1, trials: 8 }
  );
  assert.equal(result.testStatus, 'BLOCKED_SMALL_EXPECTED_COUNTS');
  assert.equal(result.pValue, null);
  assert.ok(Number.isFinite(result.differenceInterval.lower));
});

test('invalid proportion counts and confidence levels are rejected', () => {
  assert.throws(() => wilsonInterval(11, 10), /Require/);
  assert.throws(() => wilsonInterval(1, 0), /Require/);
  assert.throws(() => wilsonInterval(1, 2, 1), /confidenceLevel/);
});

test('least-squares regression recovers a perfect line and labels it non-causal', () => {
  const result = leastSquaresRegression([
    { x: 1, y: 3 }, { x: 2, y: 5 }, { x: 3, y: 7 }, { x: 4, y: 9 }
  ]);
  assert.ok(Math.abs(result.intercept - 1) < 1e-12);
  assert.ok(Math.abs(result.slope - 2) < 1e-12);
  assert.ok(Math.abs(result.rSquared - 1) < 1e-12);
  assert.equal(result.residualStandardError, 0);
  assert.match(result.interpretation, /does not establish causation/);
});

test('regression rejects insufficient, malformed, and constant-x observations', () => {
  assert.throws(() => leastSquaresRegression([{ x: 1, y: 2 }, { x: 2, y: 4 }]), /three observations/);
  assert.throws(() => leastSquaresRegression([{ x: 1, y: 2 }, { x: 1, y: 3 }, { x: 1, y: 4 }]), /variation in x/);
  assert.throws(() => leastSquaresRegression([{ x: 1, y: 2 }, { x: NaN, y: 3 }, { x: 3, y: 4 }]), /finite/);
});
