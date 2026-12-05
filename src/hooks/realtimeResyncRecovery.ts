export async function refreshAndAcknowledgeResync(
  refresh: () => Promise<boolean>,
  acknowledge: () => void,
  isActive: () => boolean = () => true,
): Promise<boolean> {
  try {
    const refreshed = await refresh();
    if (refreshed && isActive()) acknowledge();
    return refreshed;
  } catch {
    return false;
  }
}
