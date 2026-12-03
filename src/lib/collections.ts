export const groupBy = <T>(
  items: Iterable<T>,
  keyOf: (item: T) => string,
): Map<string, Array<T>> => {
  const groups = new Map<string, Array<T>>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) {
      group.push(item);
    } else {
      groups.set(key, [item]);
    }
  }
  return groups;
};

/** A loop: spreading ~150k values into `Math.min` overflows the call stack. */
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
