const DOMAIN_REGEX = /^(?=.{1,253}$)(?!-)[A-Za-z0-9-]{1,63}(?<!-)(\.(?!-)[A-Za-z0-9-]{1,63}(?<!-))*\.[A-Za-z]{2,}$/;

export function isValidDomain(input) {
  if (!input || typeof input !== 'string') return false;
  const trimmed = input.trim().toLowerCase();
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return false;
  if (trimmed.includes('/')) return false;
  return DOMAIN_REGEX.test(trimmed);
}
