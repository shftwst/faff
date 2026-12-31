// The environment this program was started in, as data to hand to what it starts.

export const hostEnvironment = (): ReadonlyMap<string, string> =>
  new Map(Object.entries(process.env).flatMap(([name, value]) => (value === undefined ? [] : [[name, value] as const])));
