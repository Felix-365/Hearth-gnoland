export async function runWithInFlightGuard<T>(
  guard: { current: boolean },
  action: () => Promise<T>,
): Promise<T | undefined> {
  if (guard.current) return undefined;
  guard.current = true;
  try {
    return await action();
  } finally {
    guard.current = false;
  }
}
