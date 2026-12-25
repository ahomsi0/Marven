/**
 * How to run a command line the user or a model wrote: `sh -c` on Unix, and
 * `cmd.exe` on Windows, where sh isn't installed by default. Spread `options`
 * into the spawn options: on Windows, Node would otherwise escape the quotes
 * inside the command, and cmd.exe would look for a program with `\"` in its name.
 */
export function shellInvocation(command: string): { shell: string; args: string[]; options: { windowsVerbatimArguments?: boolean } } {
  if (process.platform === "win32") {
    return { shell: process.env.ComSpec || "cmd.exe", args: ["/d", "/s", "/c", `"${command}"`], options: { windowsVerbatimArguments: true } };
  }
  return { shell: "sh", args: ["-c", command], options: {} };
}
