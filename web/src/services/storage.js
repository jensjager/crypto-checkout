/**
 * Safe localStorage wrapper with namespace scoping for deployment keys.
 */

export function createStorage(deploymentKey) {
  const prefix = deploymentKey ? `${deploymentKey}/` : "";

  function get(key, fallback = null) {
    try {
      const item = localStorage.getItem(`${prefix}${key}`);
      return item ? JSON.parse(item) : fallback;
    } catch {
      return fallback;
    }
  }

  function set(key, value) {
    try {
      if (value === null || value === undefined) {
        localStorage.removeItem(`${prefix}${key}`);
      } else {
        localStorage.setItem(`${prefix}${key}`, JSON.stringify(value));
      }
    } catch {
      // Storage unavailable or quota exceeded; gracefully ignore
    }
  }

  function remove(key) {
    try {
      localStorage.removeItem(`${prefix}${key}`);
    } catch {
      // Ignore
    }
  }

  return { get, set, remove };
}
