// GitHub sign-in for Decap CMS, as a Cloudflare Worker.
//
// Decap opens  <worker>/auth  in a pop-up. The worker sends the visitor to GitHub to approve access,
// GitHub returns to  <worker>/callback  with a one-time code, the worker swaps the code for a token
// and hands the token back to the Decap window that opened the pop-up.
//
// Settings (Cloudflare dashboard → the worker → Settings → Variables and Secrets):
//   GITHUB_CLIENT_ID      from the GitHub OAuth App            (plain text)
//   GITHUB_CLIENT_SECRET  from the GitHub OAuth App            (secret)
//   ALLOWED_ORIGINS       the site's origin(s), comma-separated, e.g.
//                         https://alexei.github.io,http://localhost:8080

const html = (body, status = 200) =>
  new Response(`<!doctype html><meta charset="utf-8"><title>Signing in</title><body>${body}</body>`, {
    status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });

// The page shown in the pop-up after GitHub: it tells the opener it is ready, waits for the opener
// to answer, and only then sends the result, and only to an allowed origin.
function reply(env, status, content) {
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean);
  const message = `authorization:github:${status}:${JSON.stringify(content)}`;
  const data = JSON.stringify({ allowed, message }).replace(/</g, '\\u003c');
  return html(`<p>${status === 'success' ? 'Signed in. You can close this window.' : 'Sign-in failed. Close this window and try again.'}</p>
<script>
(() => {
  const { allowed, message } = ${data};
  if (!window.opener) return;
  window.addEventListener('message', function receive(e) {
    if (!allowed.includes(e.origin)) return;
    window.removeEventListener('message', receive);
    window.opener.postMessage(message, e.origin);
    setTimeout(() => window.close(), 300);
  });
  window.opener.postMessage('authorizing:github', '*');
})();
</script>`);
}

const cookie = (req, name) => {
  const m = (req.headers.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? m[1] : null;
};

export default {
  async fetch(req, env) {
    const url = new URL(req.url);

    if (url.pathname === '/auth') {
      if (url.searchParams.get('provider') && url.searchParams.get('provider') !== 'github') return html('Only GitHub is supported.', 400);
      if (!env.GITHUB_CLIENT_ID) return html('GITHUB_CLIENT_ID is not set on the worker.', 500);
      const scope = url.searchParams.get('scope') === 'repo' ? 'repo' : 'public_repo';
      const state = crypto.randomUUID();
      const to = new URL('https://github.com/login/oauth/authorize');
      to.searchParams.set('client_id', env.GITHUB_CLIENT_ID);
      to.searchParams.set('redirect_uri', `${url.origin}/callback`);
      to.searchParams.set('scope', scope);
      to.searchParams.set('state', state);
      return new Response(null, { status: 302, headers: {
        location: to.toString(),
        'set-cookie': `decap_oauth_state=${state}; Path=/callback; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
      } });
    }

    if (url.pathname === '/callback') {
      const code = url.searchParams.get('code'), state = url.searchParams.get('state');
      if (!code || !state || state !== cookie(req, 'decap_oauth_state')) return reply(env, 'error', { message: 'The sign-in link expired or was not started here.' });
      const res = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'decap-oauth-worker' },
        body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code, redirect_uri: `${url.origin}/callback` }),
      });
      const data = await res.json().catch(() => ({}));
      if (!data.access_token) return reply(env, 'error', { message: data.error_description || 'GitHub did not return a token.' });
      return reply(env, 'success', { token: data.access_token, provider: 'github' });
    }

    return html('Decap CMS sign-in service. Nothing to see here.');
  },
};
