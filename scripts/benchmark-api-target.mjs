export function isAllowedNetlifyHealthUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      url.hostname.toLowerCase() === "ryanai.netlify.app" &&
      (url.port === "" || url.port === "443") &&
      (url.pathname === "/api/health" || url.pathname === "/api/health/") &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash;
  } catch {
    return false;
  }
}
