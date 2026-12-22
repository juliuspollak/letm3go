// The Frost Siege rules live next to the Supabase submit function so the client
// and the server replay evaluate the same code. This module re-exports them for
// the app.
export * from '../../supabase/functions/_shared/frostSiege/defs.js';
