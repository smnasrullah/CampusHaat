# Cloudflare in front of the API

Render already puts Cloudflare in front of `*.onrender.com`, and the WebSocket upgrade works through it (checked
2026-12-09: `101 Switching Protocols`). If you add your own Cloudflare zone in front of a custom domain:

- **Network → WebSockets: On.**
- **Caching → Cache Rules:** bypass the cache for `/api/*`. The API sends `Cache-Control: no-store` on private
  answers. A rule that caches everything would still serve one user's page to another.
- **SSL/TLS: Full (strict).** Flexible would send the API plain HTTP, and the session cookie is `Secure`.
- Idle WebSockets: Cloudflare closes a connection after about 100 s with no traffic. Clients ping every 25 s, so a
  live socket is never idle that long.
- Do not turn on "Rocket Loader" or "Auto Minify" for the web app: the Content-Security-Policy refuses injected scripts.
