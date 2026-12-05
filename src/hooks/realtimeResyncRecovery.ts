export async function refreshAndAcknowledgeResync(
  refresh: () => Promise<boolean>,
  acknowledge: () => void,
): Promise<boolean> {
  try {
    const refreshed = await refresh();
    if (refreshed) acknowledge();
    return refreshed;
  } catch {
    return false;
  }
}
