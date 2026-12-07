# ADR-2026-12-07: Account avatar uses the vendor image service

## Background

The Account page previously converted an image to a Base64 data URL and saved it
only in browser `localStorage`. It called an unimplemented `/api/v1/account`
endpoint, so the avatar was not persisted across browsers or accounts and the
vendor `userIcon` remained unchanged.

The vendor web application already uses `POST /user/uploadUserImage` with a
multipart field named `images`, then writes the returned URL to the user's
`userIcon` through `POST /user/update`.

## Decision

1. The vendor user profile remains the authoritative source for the avatar URL.
2. The browser sends a validated PNG, JPEG, WebP or GIF to the BSF backend as a
   Base64 JSON payload with a maximum decoded size of 10 MB. Before upload, the
   browser resizes the image to a maximum dimension of 1024 pixels, flattens
   transparency onto white, and encodes JPEG at quality 0.85. The vendor image
   service accepts WebP uploads but returns HTTP 400 when serving those URLs, so
   WebP is not used for account avatars.
3. The BSF backend verifies the declared MIME type against the file signature,
   uploads the image to the vendor service, and updates the vendor user's
   `userIcon`.
4. BSF mirrors the resulting URL in `users.metadata.vendor.userIcon` so sessions
   and account views can read it without another vendor call.
5. Removing an avatar clears the vendor `userIcon` and removes the local mirror.
6. The browser never receives the vendor token and never calls the vendor
   directly.
7. Avatar URLs are written through the dedicated `POST /user/updateIcon`
   endpoint. This endpoint accepts the signed-in child user's own token and the
   target user ID, so avatar changes do not use `/user/update` or require a
   parent-account collector credential.

## Rejected alternatives

- Browser-only Base64 storage: not durable and not shared across sessions.
- Direct browser-to-vendor upload: exposes vendor credentials or requires a
  separate untrusted upload flow.
- Local database blob as the primary copy: diverges from vendor login data and
  creates two conflicting avatar sources.
- Accepting arbitrary image bytes without signature validation: unsafe content
  could be mislabeled as an image.

## Affected modules

- `backend/src/routes/account.js`
- `backend/src/providers/vendor-user-image.js`
- `backend/src/providers/vendor-user.js`
- `backend/src/middleware/session.js`
- `src/ui/pages/account.js`
- `src/ui/api-client.js`
- `backend/deploy/nginx-*.conf`

## Validation

- Unit tests cover signature validation, MIME mismatch rejection, multipart field
  naming, token forwarding and relative URL normalization.
- The `test` vendor account successfully uploaded an image and updated
  `userIcon`; the original avatar was restored after the test.
- The vendor accepted an empty `userIcon` for removal.
- Full frontend and backend suites pass.
