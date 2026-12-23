/**
 * Keep the API key on the server it was meant for.
 *
 * HTTP clients replay custom headers such as `X-API-Key` when a server answers
 * with a redirect, even towards another host. Neither transport may do that.
 *
 * @module client/redirects
 */

function redirectError(from: string, location: string | null): Error {
  let target = 'another address';
  try {
    if (location) target = new URL(location, from).origin;
  } catch {
    // Unparseable Location header: keep the generic wording.
  }
  return new Error(
    `${new URL(from).origin} redirects to ${target}. The request was stopped so that your API key is not sent there.\n` +
      'Check the configured server URL.'
  );
}

/** Native fetch for authenticated requests: a redirect is an error, never followed. */
export async function fetchWithoutRedirect(url: string, init: RequestInit): Promise<Response> {
  const response = await fetch(url, { ...init, redirect: 'manual' });
  const redirected =
    response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400);
  if (redirected) throw redirectError(url, response.headers.get('location'));
  return response;
}

/** Axios `beforeRedirect` hook: follow redirects inside the same origin only. */
export function sameOriginRedirectsOnly(baseUrl: string) {
  return (options: Record<string, unknown>): void => {
    const target = String(options.href ?? '');
    let same = false;
    try {
      same = new URL(target).origin === new URL(baseUrl).origin;
    } catch {
      // Unknown target: refuse it.
    }
    if (!same) throw redirectError(baseUrl, target);
  };
}
