// Linear model runtime (logistic regression and other linear classifiers exported as JSON).
// Supports exact per-feature contributions: logit = intercept + sum_i coef_i * x_i.

export function linearLogit(coefficients, intercept, sparseOrDense) {
  let z = intercept;
  const contributions = [];
  if (sparseOrDense instanceof Map) {
    for (const [i, v] of sparseOrDense) {
      const c = coefficients[i] * v;
      z += c;
      if (c !== 0) contributions.push({ index: i, value: v, contribution: c });
    }
  } else {
    for (let i = 0; i < sparseOrDense.length; i++) {
      const v = sparseOrDense[i];
      const c = coefficients[i] * v;
      z += c;
      contributions.push({ index: i, value: v, contribution: c });
    }
  }
  return { z, contributions };
}

export const sigmoid = (z) => (z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z)));
