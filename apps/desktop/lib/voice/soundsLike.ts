// Whether a word that was heard could be one of the user's wake words. Speech
// engines know common words best: "Jarvis" comes back as "Jovis", "Javis",
// "Jervous" or "Drivers", depending on who says it. Pure.

/** The consonants, by the sound they make; null when the word isn't in Latin letters. */
function sounds(word: string): { key: string; syllables: number; open: boolean } | null {
  let w = word.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f'’]/g, "");
  if (!/^[a-z]+$/.test(w)) return null;
  w = w.replace(/e$/, "").replace(/es$/, "s");
  const syllables = w.match(/[aeiouy]+/g)?.length ?? 0;
  const key = w
    .replace(/^(?:kn|gn|pn)/, "n").replace(/^wr/, "r").replace(/^ps/, "s")
    .replace(/^(?:dr|tr)(?=[aeiouy])/, "j") // "drivers" for "Jarvis"
    .replace(/tch|ch|dg|sh/g, "j").replace(/ph/g, "f").replace(/th/g, "t").replace(/ck|qu?|c(?![eiy])|x/g, "k")
    .replace(/c/g, "s").replace(/g(?=[eiy])/g, "j").replace(/z/g, "s").replace(/w/g, "v")
    .replace(/(?<=[aeiouy])r(?![aeiouy])/g, "") // often not pronounced, or not heard
    .replace(/(?<=.)h/g, "")
    .replace(/[aeiouy]/g, "")
    .replace(/(.)\1+/g, "$1");
  return { key, syllables, open: /^[aeiouy]/.test(w) };
}

/**
 * Words with too few consonants have too many lookalikes ("Nova" and "never"),
 * so those must be heard as they are written.
 */
export function soundsLike(heard: string, wanted: string): boolean {
  if (heard.toLowerCase() === wanted.toLowerCase()) return true;
  if (EVERYDAY.has(heard.toLowerCase())) return false;
  const a = sounds(heard);
  const b = sounds(wanted);
  return !!a && !!b && b.key.length >= 3 && a.key === b.key && a.syllables === b.syllables && a.open === b.open;
}

/** Said all the time and heard right, so they're never taken for a name ("could" for "Claude", "someone" for "Simon"). */
const EVERYDAY = new Set(
  ("could cold called called's someone summon simmer doctor mister master fired forward forwards gives given government company computer " +
  "about after again against almost already always another because become before began behind believe better between both bring brought business " +
  "certain change children city close closed comes coming course country different does done down during early enough even every everyone everything " +
  "example family father felt find first found friend friends front general getting goes going gone good great group hand hands hard have having head heard held help here herself " +
  "high himself hold home hours house however hundred important inside instead interest just keep kept kind knew know known land large last later least leave left less letter light little " +
  "live lived long look looked looking made make makes making matter maybe means might minutes money month months more morning most mother move much must myself name need never next night nothing " +
  "number office often once only open order other others outside over part party past people perhaps person place point possible power present president problem program public put question quite " +
  "rather read really reason remember right room said same second seem seemed seems sense service several should show side since small social some something sometimes soon start started state states still stood street such " +
  "system take taken talk tell than that their them themselves then there these they thing things think this those though thought three through time times today together told took toward turn turned twenty under understand until used using very " +
  "want wanted war water week weeks well went were what when where whether which while white whole whose will with within without woman women word words work worked world would write year years young your yourself " +
  "sister brother dinner summer winter weather window table paper market garden picture student teacher parent parents number center corner color colour minute moment single simple sorry normal common second seconds listen " +
  "lunch dollars later latter better letter matter finger bigger longer stronger either neither silver cover clear clever cloth clothes clouds cried crowd called cards guard garden ground grand sent send sand spend spent").split(" "),
);

/** The words in `text` that sound like `wanted` and aren't it. */
export function lookalikes(text: string, wanted: string): string[] {
  const found = new Set((text.toLowerCase().match(/[\p{L}\p{M}'’]+/gu) ?? []).slice(0, 400));
  return [...found].filter((w) => w !== wanted.toLowerCase() && soundsLike(w, wanted));
}
