const { isIP } = require("node:net");

// Keep URL query parameters out of both clients' TLS configuration.
module.exports = function redisOptions(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("A valid REDIS_URL is required");
  }
  if (url.protocol !== "rediss:" || !url.hostname || url.search || url.hash ||
      isIP(url.hostname.replace(/^\[|\]$/g, "")) || !/^\/(?:\d+)?$/.test(url.pathname || "/")) {
    throw new Error("REDIS_URL requires rediss:// and a certificate DNS name");
  }
  const tls = { rejectUnauthorized: true, servername: url.hostname };
  return {
    bull: {
      host: url.hostname,
      port: Number(url.port || 6379),
      db: Number(url.pathname.slice(1) || 0),
      username: decodeURIComponent(url.username) || undefined,
      password: decodeURIComponent(url.password) || undefined,
      tls
    },
    client: { url: url.href, socket: { tls: true, ...tls } }
  };
};
