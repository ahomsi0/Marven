// What was said as an answer to something Marven asked: "Can I run this?" or
// "Which model?". Pure.
//
// `called`: said after "Hey Marven" or with the microphone button. Words that
// were only overheard count when they can't be anything but the answer, so a
// "yes" to someone in the room never runs a command.

import type { ModelChoice } from "@/lib/usableModels";
import { soundsLike } from "./soundsLike";

const tidy = (text: string) => text.toLowerCase().replace(/[’]/g, "'").replace(/[^\p{L}\p{M}\p{N}'\s.-]/gu, " ").replace(/[.-]+(?=\s|$)/g, " ").replace(/\s+/g, " ").trim();

const IT = "(?: (?:it|this|that|the command|the change))?";
const PLEASE = "(?: please)?";
const only = (words: string) => new RegExp(`^(?:${words})$`, "u");
const NO_CLEAR = only(`(?:no )?(?:do not|don't) (?:approve|allow|run|do)${IT}${PLEASE}|(?:no )?(?:deny|denied|reject|rejected|refuse)${IT}${PLEASE}|no don't|أرفض|ارفض|مرفوض`);
const YES_CLEAR = only(`(?:yes )?(?:i )?(?:approve|approved|approves|allow)${IT}${PLEASE}|(?:موافق|أوافق|اوافق|وافق) على (?:الأمر|الامر|التغيير|هذا|ذلك)`);
const NO = only(`no|nope|nah|no thanks|no thank you|don't|do not|لا`);
const YES = only(`(?:yes|yeah|yep|yup|sure|ok|okay)(?: (?:yes|sure|ok|okay|please|go ahead|do it|run it))?|go ahead|do it|run it|موافق|أوافق|اوافق|نعم|أيوه|ايوه|أجل|تمام`);

/** Whether the user lets him do it; null when it wasn't an answer. */
export function approvalAnswer(text: string, called: boolean): boolean | null {
  const said = tidy(text);
  if (NO_CLEAR.test(said)) return false;
  if (YES_CLEAR.test(said)) return true;
  if (!called) return null;
  return NO.test(said) ? false : YES.test(said) ? true : null;
}

const NUMBERS = [
  "1|one|first|واحد|واحدة|الأول|الاول|الأولى", "2|two|second|اثنان|اثنين|إثنين|الثاني|الثانية", "3|three|third|ثلاثة|الثالث|الثالثة",
  "4|four|fourth|أربعة|اربعة|الرابع|الرابعة", "5|five|fifth|خمسة|الخامس|الخامسة", "6|six|sixth|ستة|السادس|السادسة",
  "7|seven|seventh|سبعة|السابع|السابعة", "8|eight|eighth|ثمانية|الثامن|الثامنة", "9|nine|ninth|تسعة|التاسع|التاسعة",
].map((w) => new RegExp(`^(?:${w})$`));
const AROUND_NUMBER = /^(?:the|number|option|please|use|pick|choose|take|go|with|model|رقم|الرقم|نموذج|النموذج|استخدم|اختر|خذ)$/;
const FILLER = /^(?:please|use|using|try|pick|choose|select|take|go|with|i|want|would|like|i'd|i'll|let's|the|a|model|models|from|on|by|of|option|number|version|one|نموذج|النموذج|استخدم|اختر|خذ|أريد|اريد|من|لو|سمحت)$/;
const SAME = /^(?:(?:the )?same(?: one)?|(?:the )?(?:current|usual)(?: one)?|keep it|yes|ok|okay|any(?: one)?|whatever|نفسه|نفس النموذج|الحالي|نعم|أي واحد)$/;
/** What speech engines write for the names they don't know, and the names in Arabic. */
const SAID_AS: Record<string, string> = {
  cloud: "claude", clod: "claude", claud: "claude", grok: "groq", grock: "groq", lama: "llama", chatgpt: "gpt", jipiti: "gpt",
  "كلود": "claude", "جروك": "groq", "غروك": "groq", "لاما": "llama", "جيميني": "gemini", "جيمناي": "gemini", "كوين": "qwen", "ميسترال": "mistral",
  "أولاما": "ollama", "اولاما": "ollama", "سونيت": "sonnet", "أوبوس": "opus", "اوبوس": "opus", "هايكو": "haiku",
};
const KNOWN_AS: Partial<Record<ModelChoice["provider"], string>> = { anthropic: "claude", openai: "gpt", claudecode: "claude" };
const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);

/** How well `name` names a model: 0 is best, null isn't it. */
function nameRank(name: string[], c: ModelChoice, called: boolean): number | null {
  const joined = name.join("");
  const short = words(c.name).join("");
  if (joined === short || joined === words(c.name.split(":")[0]).join("")) return 0;
  const its = words(c.model);
  const known = words(KNOWN_AS[c.provider] ?? "");
  // Overheard, it has to be the name itself.
  const among = (list: string[]) => name.every((w) => list.some((i) => i === w || (called && w.length >= 4 && soundsLike(w, i))));
  // "OpenAI" is OpenAI, not the "openai/gpt-oss" that Groq runs.
  if (joined === words(c.by).join("") || (known.length && among(known))) return 1;
  // "Code" or "studio" alone is no name.
  if (among([...its, ...known, ...words(c.by), words(c.by).join("")]) && (called || name.some((w) => its.includes(w) || known.includes(w)))) return 2;
  return joined.length >= 4 && words(c.model).join("").includes(joined) ? 3 : null;
}

/** The model that was named, or given by its number in the list shown. */
export function namedModel(text: string, shown: ModelChoice[], all: ModelChoice[], called: boolean): ModelChoice | null {
  const plain = tidy(text).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660));
  const said = words(plain.replace(/\bchat g ?p ?t\b/g, "gpt").replace(/\bg p t\b/g, "gpt").replace(/(?:(?:تشات|شات) )?جي ?بي ?تي/g, "gpt"));
  if (said.length === 0 || said.length > 8) return null;
  const numbered = said.filter((w) => !AROUND_NUMBER.test(w));
  const digit = numbered.length === 2 && numbered[1] === "one" ? numbered[0] : numbered.length === 1 ? numbered[0] : "";
  const at = NUMBERS.findIndex((n) => n.test(digit));
  if (at >= 0) return shown[at] ?? null;
  if (called && SAME.test(plain)) return all.find((c) => c.current) ?? all[0] ?? null;
  const name = said.filter((w) => !FILLER.test(w)).map((w) => SAID_AS[w] ?? w);
  if (!name.some((w) => /\p{L}{3}/u.test(w))) return null;
  let best: { choice: ModelChoice; rank: number } | null = null;
  for (const choice of all) {
    const rank = nameRank(name, choice, called);
    if (rank !== null && (!best || rank < best.rank)) best = { choice, rank };
  }
  return best?.choice ?? null;
}
