// Replaces the unmaintained xss-clean and hpp packages, which both assign to
// req.query. Express 5 exposes req.query as a read-only getter, so those
// assignments are lost. Behaviour is kept the same:
//   - xss-clean: escape "<" in every incoming string (body and query).
//   - hpp: when a query parameter repeats, keep the last value and move the
//     full array to req.queryPolluted.

const MAX_DEPTH = 32;

const escapeString = (value) => value.replace(/</g, "&lt;");

// Mutates in place so keys such as "__proto__" stay ordinary own properties
// instead of being re-assigned onto a fresh object's prototype.
function clean(value, depth = 0) {
  if (typeof value === "string") return escapeString(value);
  if (!value || typeof value !== "object" || depth > MAX_DEPTH) return value;

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = clean(value[i], depth + 1);
    return value;
  }

  for (const key of Object.keys(value)) {
    const cleaned = clean(value[key], depth + 1);
    const safeKey = escapeString(key);
    if (safeKey !== key) {
      delete value[key];
      Object.defineProperty(value, safeKey, {
        value: cleaned, writable: true, enumerable: true, configurable: true
      });
    } else {
      value[key] = cleaned;
    }
  }
  return value;
}

function sanitizeRequest(req, res, next) {
  if (req.body && typeof req.body === "object") clean(req.body);

  const query = clean({ ...req.query });
  const polluted = {};
  for (const key of Object.keys(query)) {
    if (Array.isArray(query[key])) {
      polluted[key] = query[key];
      query[key] = query[key][query[key].length - 1];
    }
  }

  Object.defineProperty(req, "query", {
    value: query, writable: true, enumerable: true, configurable: true
  });
  req.queryPolluted = polluted;
  next();
}

module.exports = { sanitizeRequest, clean };
