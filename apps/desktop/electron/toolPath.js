// The PATH for the programs Marven starts, plus the usual Homebrew and
// version-manager folders when the login shell's PATH doesn't have them. Those
// only exist on macOS and Linux, so Windows' own PATH is left as it is.

/** @param {{ PATH?: string, HOME?: string }} env */
function toolPath(env, platform = process.platform) {
  const current = env.PATH || '';
  if (platform === 'win32') return current;
  const home = env.HOME;
  const extras = [
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    '/usr/local/sbin',
    ...(home ? ['.nvm/current/bin', '.volta/bin', '.bun/bin', '.cargo/bin'].map((dir) => `${home}/${dir}`) : []),
  ];
  const have = current.split(':').filter(Boolean);
  return [...have, ...extras.filter((dir) => !have.includes(dir))].join(':');
}

module.exports = { toolPath };
