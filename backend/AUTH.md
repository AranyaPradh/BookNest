# Authentication sessions

Run commands from `backend`. Apply the schema on each environment with `npm run db:migrate`.
The local development migration has already been applied.

Configuration (see `.env.example`):

- `JWT_ACCESS_SECRET`: a cryptographically random secret of at least 32 characters.
- `JWT_ACCESS_EXPIRES_IN`: defaults to `15m`.
- `REFRESH_TOKEN_TTL_DAYS`: defaults to `7`; rotation preserves the original absolute expiry.
- `FRONTEND_ORIGIN`: exact frontend origin, without a trailing slash; defaults to
  `http://localhost:5173` in development and must be set explicitly in production.

| Endpoint | Credentials | Result |
| --- | --- | --- |
| `POST /api/v1/auth/login` | JSON email and password | Access JWT and refresh cookie |
| `POST /api/v1/auth/refresh` | Refresh cookie | New access JWT and rotated refresh cookie |
| `POST /api/v1/auth/logout` | Refresh cookie | Revokes the current session family and clears the cookie |
| `POST /api/v1/auth/logout-all` | Bearer access JWT | Revokes all refresh sessions for that user and clears the cookie |
| `GET /api/v1/auth/me` | Bearer access JWT | Current user profile |

For login, refresh, and both logout endpoints, send `X-Requested-With: XMLHttpRequest`.
This is also required in Postman. Postman stores the refresh cookie automatically.
The browser must send cookies with `credentials: "include"`:

```js
const response = await fetch(`${API_URL}/api/v1/auth/refresh`, {
  method: "POST",
  credentials: "include",
  headers: { "X-Requested-With": "XMLHttpRequest" }
});
```

Refresh tokens never appear in JSON responses or database plaintext. Cookies are
HttpOnly, scoped to `/api/v1/auth`, and use Secure/SameSite=None in production
(HTTPS required), or SameSite=Lax for local development. Cross-site deployments
also depend on browser third-party cookie policies; same-site frontend/API domains
avoid that dependency.

Only one refresh request should be in flight per session, including across browser
tabs. Reusing a rotated token revokes its whole family and requires login again.
Logout prevents token renewal; previously issued access JWTs remain valid until expiry.

`npm test` runs automated tests with model stubs and does not modify the database.
