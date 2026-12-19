/**
 * Upper bounds in seconds for a database query or two, up to a stuck one. Every bucket is a row of
 * a heatmap in Grafana, so the steps are small and even on a logarithmic scale.
 */
export const DURATION_BUCKETS = [
  0.001, 0.0015, 0.002, 0.003, 0.005, 0.007, 0.01, 0.015, 0.02, 0.03, 0.05,
  0.07, 0.1, 0.15, 0.2, 0.3, 0.5, 0.7, 1, 2, 5, 10,
];

export const BATCH_SIZE_BUCKETS = [1, 2, 5, 10, 25, 50, 100, 150, 200];
