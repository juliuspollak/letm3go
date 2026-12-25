# Production Auth redirects and email confirmation

25 December 2026. This records the fix for TestFlight build 1.0 (161) signup confirmation links opening Safari with “cannot open the page”.

## Root cause

The hosted Supabase project (`subobfmlkfqcsaekygat` / production URL `https://subobfmlkfqcsaekygat.supabase.co`) had:

- Site URL `http://localhost:3000`.
- An empty redirect allow-list.

The native app correctly asked for `au.jpollak.journey://auth/callback` during signup and `au.jpollak.journey://auth/callback?flow=recovery` during password recovery (`src/lib/auth.js`, `src/lib/nativeOAuth.js`). Because that URL was not allow-listed, Supabase Auth rejected it and fell back to the Site URL. The confirmation email’s `{{ .ConfirmationURL }}` therefore redirected the iPhone to `http://localhost:3000/...`, which Safari cannot open. The app’s iOS URL scheme, SceneDelegate forwarding and PKCE callback handler were already correct; no app rebuild was required.

The repository `supabase/config.toml` is local CLI configuration and never configured hosted Auth. It now documents the hosted values and also lists the recovery callback for local parity.

## Hosted configuration applied

Management API `PATCH /v1/projects/{ref}/config/auth`:

- Site URL: `https://letm3go.au`
- Redirect URLs:
  - `https://letm3go.au`
  - `https://letm3go.au/**`
  - `https://letm3go.au/?flow=recovery`
  - `https://www.letm3go.au`
  - `https://www.letm3go.au/**`
  - `http://localhost:5173`, `http://localhost:5173/**`
  - `http://127.0.0.1:5173`, `http://127.0.0.1:5173/**`
  - `au.jpollak.journey://auth/callback`
  - `au.jpollak.journey://auth/callback?flow=recovery`

Email confirmation remains enabled (`mailer_autoconfirm: false`); no alternate authentication system was introduced. `https://letm3go.au/**` also covers browser signup/recovery callbacks when the web app is available.

## Verification against production

- Read back the hosted Auth config and confirmed both the production Site URL and both exact native callback entries.
- Confirmation email template still uses `<a href="{{ .ConfirmationURL }}">`; recovery template still uses `<a href="{{ .ConfirmationURL }}">`.
- Admin-generated signup and recovery links were checked with the live verify endpoint:
  - Confirmation redirect: `303` to `au.jpollak.journey://auth/callback`.
  - Recovery redirect: `303` to `au.jpollak.journey://auth/callback?flow=recovery`.
  - An unapproved redirect (`https://evil.example/steal`) fell back to `https://letm3go.au`, not the supplied URL.
- Full production signup/PKCE flow with a real delivered confirmation email:
  1. `signUp` requested `au.jpollak.journey://auth/callback`; a PKCE verifier was stored.
  2. The confirmation email arrived and its verification link redirected with `303` to `au.jpollak.journey://auth/callback?code=...`.
  3. The app callback parser/handler exchanged the code and produced a session with `email_confirmed_at`.
  4. The disposable production test user was deleted.
- Recovery: the hosted recovery verify redirect and `flow=recovery` preservation were verified with a live generated link, and the app source uses the matching PKCE exchange/update-password path. A second live recovery email could not be sent during this check because the project’s existing `rate_limit_email_sent` is `2/hour` and the bucket was already used by the real signup plus the confirmation verification. The setting was not changed and no workaround was added.

## Operational notes

- Existing build 161 users: old email links still contain the previous localhost fallback. Submit “Create account” again with the same email/password (Supabase resends confirmation for an unconfirmed account) or use “Resend confirmation” where shown, then open the new email. No app rebuild is required.
- Keep the exact recovery URL entry in addition to the signup callback: Supabase validates the redirect string including its query parameters.
- The project still uses Supabase’s default email sender and `rate_limit_email_sent = 2`. Configure custom SMTP/sender and a reviewed production rate limit before broader external testing.
