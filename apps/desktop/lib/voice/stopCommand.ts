// "Hey Marven, stop" while Marven is busy: a short spoken command that only
// asks to stop. Anything longer ("stop the server and restart it") is a real
// request and waits like any other.

const STOP_WORDS = /^(?:please\s+)?(?:stop|cancel|halt|abort|enough|never ?mind|shut up|be quiet|quiet)(?:\s+(?:it|that|now|please|talking|everything))*[\s.!,]*$/i;

export function isStopCommand(text: string): boolean {
  return STOP_WORDS.test(text.trim());
}
