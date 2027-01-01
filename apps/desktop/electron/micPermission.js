'use strict';

const originOf = (value) => {
  try { return new URL(value).origin; } catch { return ''; }
};
const isMicPermission = (permission) => permission === 'media' || permission === 'microphone';

/**
 * Lets Marven's own pages use the microphone (the system still asks) and see
 * the microphones' names, and nothing else that might end up loaded. Both
 * handlers are needed: the check also decides what the list of microphones
 * shows. Electron gives it the origin with a slash at the end.
 */
function allowMicrophone(session, appOrigin) {
  session.setPermissionCheckHandler((wc, permission, requestingOrigin) =>
    isMicPermission(permission) && originOf(requestingOrigin || (wc ? wc.getURL() : '')) === appOrigin);
  session.setPermissionRequestHandler((wc, permission, callback, details) => {
    const origin = originOf((details && details.requestingUrl) || (wc ? wc.getURL() : ''));
    callback(isMicPermission(permission) && origin === appOrigin);
  });
}

module.exports = { allowMicrophone };
