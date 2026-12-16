// electron/appCsp.js
//
// Response headers for the app's own origin. Every page and API response
// gets the app's Content-Security-Policy, which includes
// `frame-ancestors 'none'`. Workspace previews are the exception: the editor
// shows them in an iframe, so stamping that policy on them made Chromium
// refuse to render the frame (a blank preview) and also replaced the
// preview route's own sandbox policy. Previews keep their route's policy (a
// sandbox is always enforced) and may only be framed by the app itself.
//
// Kept free of Electron imports so it can be unit-tested.

const PREVIEW_PREFIX = '/api/workspace/preview/';
// Other routes the editor shows in an iframe: a page outside the workspace
// folder (serve) and raw file bytes (images, PDFs). They set their own policy.
const FRAMED_PATHS = ['/api/workspace/serve', '/api/workspace/files/raw'];
// Raw bytes may be a PDF, which Chromium's viewer won't render in a sandboxed
// document; that route decides itself (it sandboxes everything but PDFs).
const NO_FORCED_SANDBOX = ['/api/workspace/files/raw'];
const FALLBACK_PREVIEW_CSP = "sandbox allow-scripts; default-src 'self' data: blob:";

// Mini Me's preview window shows the project server (electron/projectServer.js,
// 127.0.0.1 only) in an iframe; only that page may frame it.
const MINI_ME_PREVIEW_PAGE = '/companion/preview';

function isMiniMePreviewPage(url, appOrigin) {
  if (!url.startsWith(appOrigin)) return false;
  try {
    return new URL(url).pathname === MINI_ME_PREVIEW_PAGE;
  } catch {
    return false;
  }
}

function pathOf(url) {
  try {
    return new URL(url).pathname;
  } catch {
    return '';
  }
}

function isPreviewUrl(url, appOrigin) {
  if (!url.startsWith(appOrigin)) return false;
  const p = pathOf(url);
  return p.startsWith(PREVIEW_PREFIX) || FRAMED_PATHS.includes(p);
}

/**
 * @param {string} url
 * @param {Record<string, string[]>} headers
 * @param {{ appOrigin: string, csp: string }} opts
 */
function withAppCsp(url, headers, { appOrigin, csp }) {
  if (!url.startsWith(appOrigin)) return headers;
  if (!isPreviewUrl(url, appOrigin)) {
    const policy = isMiniMePreviewPage(url, appOrigin) ? `${csp}; frame-src http://127.0.0.1:*` : csp;
    return { ...headers, 'Content-Security-Policy': [policy] };
  }
  const rest = {};
  let own = '';
  for (const [key, value] of Object.entries(headers || {})) {
    if (key.toLowerCase() === 'content-security-policy') own = (value || []).join('; ');
    else rest[key] = value;
  }
  let policy = own.trim() || FALLBACK_PREVIEW_CSP;
  const maySkipSandbox = own.trim() !== '' && NO_FORCED_SANDBOX.includes(pathOf(url));
  if (!maySkipSandbox && !/(^|;)\s*sandbox\b/.test(policy)) policy = `sandbox allow-scripts; ${policy}`;
  policy = policy
    .split(';')
    .map((d) => d.trim())
    .filter((d) => d && !/^frame-ancestors\b/i.test(d))
    .concat(`frame-ancestors ${appOrigin}`)
    .join('; ');
  return { ...rest, 'Content-Security-Policy': [policy] };
}

module.exports = { withAppCsp, isPreviewUrl };
