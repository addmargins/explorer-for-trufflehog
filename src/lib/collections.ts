export const bounds = (values: Iterable<number | null>): [number | null, number | null] => {
  let min: number | null = null;
  let max: number | null = null;
  for (const value of values) {
    if (value !== null) {
      min = min === null || value < min ? value : min;
      max = max === null || value > max ? value : max;
    }
  }
  return [min, max];
};
