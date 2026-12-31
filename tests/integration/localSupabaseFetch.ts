/** Fetches only loopback HTTP endpoints and rejects every HTTP redirect. */
export function fetchLocalSupabase(
  input: string | URL | Request,
  init: RequestInit = {},
): Promise<Response> {
  const requestUrl = new URL(input instanceof Request ? input.url : String(input));
  if (requestUrl.protocol !== 'http:' || requestUrl.hostname !== '127.0.0.1') {
    throw new TypeError('Integration HTTP requests must target local Supabase loopback');
  }

  return fetch(input, { ...init, redirect: 'error' });
}
