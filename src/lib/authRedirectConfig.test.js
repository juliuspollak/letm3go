// @vitest-environment node
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { NATIVE_AUTH_CALLBACK } from './nativeOAuth.js';

it('keeps signup and recovery native callbacks in the local Supabase redirect allow-list', () => {
  const config = readFileSync('supabase/config.toml', 'utf8');
  expect(config).toContain(`"${NATIVE_AUTH_CALLBACK}"`);
  expect(config).toContain(`"${NATIVE_AUTH_CALLBACK}?flow=recovery"`);
});

it('registers the native auth callback scheme in the iOS app', () => {
  const plist = readFileSync('ios/App/App/Info.plist', 'utf8');
  const scheme = new URL(NATIVE_AUTH_CALLBACK).protocol.slice(0, -1);
  expect(plist).toContain('<key>CFBundleURLSchemes</key>');
  expect(plist).toContain(`<string>${scheme}</string>`);
});
