// Where a spoken request goes in Marven's own window: Chats answers questions
// and runs the quick commands (time, apps, music), Agents does coding work in a
// project. Decided by its words, so it costs no extra request or waiting. Pure.

import { parseCommand } from "@/lib/commandParser";
import { detectClipboardAction, parseTimer } from "@/lib/chatIntents";

export type VoiceTarget =
  | "chat"
  | "agent"
  /** A project that doesn't exist yet: an agent, but not in the folder of another project. */
  | "new-project";

/** What's open when the user speaks. */
export interface VoicePlace {
  mode: "chat" | "agent";
  /** An agent with a project was used since Marven started, also when a chat is shown now. */
  project?: boolean;
}

// Whole words in any script (\b only knows Latin letters).
const word = (body: string) => new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${body})(?![\p{L}\p{N}])`, "iu");

const POLITE = /^(?:(?:please|can you|could you|would you|will you|can we|let's|lets|now|ok|okay|so|and|then|hey|yes|yeah|yep|no|great|perfect|go ahead and|(?:i|we) (?:want|need) (?:you )?to|(?:i|we)(?:'d| would) like (?:you )?to|help me|(?:can|could) you help me|من فضلك|لو سمحت|بليز|نعم)[\s,،]+)+/iu;
const ASKS_AGENT = /^(?:ask|tell|have|let|get|use)\s+(?:the\s+|my\s+)?(?:coding\s+)?agents?\b|\b(?:in|with|using)\s+(?:the\s+)?agents?\s*(?:mode)?[.!]*$/i;
const ASKS_CHAT = /^(?:in|use)\s+(?:the\s+)?chats?\b|\bin\s+(?:the\s+)?chats?[.!]*$/i;
const QUESTION = /^(?:how|what|what's|whats|why|where|when|which|who|is|are|was|were|does|do|did|should|explain|tell me|describe)\b|^(?:كيف|ما|ماذا|لماذا|ليش|وين|أين|متى|من|هل|شو|اشرح)(?!\p{L})/iu;

// Work on something that is there.
const WORK = word(String.raw`fix|debug|refactor|implement|add|change|edit|update|modify|remove|delete|rename|move|replace|write|create|make|build|compile|run|execute|test|lint|format|install|uninstall|upgrade|commit|push|pull|merge|rebase|revert|deploy|review|clean up|optimi[sz]e|convert|migrate|أصلح|اصلح|صلح|عدل|عدّل|غير|غيّر|أضف|اضف|ضيف|احذف|امسح|اكتب|شغل|شغّل|نفذ|نفّذ|ثبت|ثبّت`);
// Words that hardly mean anything but code.
const CODE = word(String.raw`code|codebase|bugs?|functions?|methods?|components?|modules?|repo|repos|repository|branch|branches|commits?|pull requests?|unit tests?|tests|test suite|linter|lint errors?|type errors?|stack trace|compiler|typescript|javascript|python|react|next ?js|node|css|html|json|sql|regex|api|apis|endpoints?|backend|back end|frontend|front end|database|schema|migrations?|dependenc(?:y|ies)|npm|pnpm|yarn|git|docker|readme|scripts?|servers?|plugins?|project|كود|الكود|مشروع|المشروع|دالة|الدالة|سكربت|السكربت|السيرفر|الخادم|قاعدة البيانات|الاختبارات`);
// Parts of a program or a site, which could also be something else.
const PART = word(String.raw`titles?|headings?|sections?|forms?|pages?|buttons?|nav ?bar|header|footer|side ?bar|layout|landing page|home ?page|web ?pages?|web ?sites?|sites?|log ?in|sign ?up|apps?|tests?|dark mode|light mode|animations?|files?|folders?|director(?:y|ies)|build|errors?|crash(?:es)?|background|colou?rs?|fonts?|logo|hero|الزر|زر|الصفحة|صفحة|الموقع|التطبيق|الملف|ملف|ملفات|المجلد|مجلد|الخلفية|الخطأ`);
const POINTS_HERE = word(String.raw`this|the|my|our|it|these|those|here|هذا|هذه|هاد|هاي`);

// Something new to build: "make me a landing page for my cafe".
// A short description may come before the noun ("a simple todo app"), but not another thing ("a logo for my site").
const NEW_PROJECT = new RegExp(
  String.raw`^(?:(?:create|build|make|design|code|develop|generate|start(?= (?:an?|another|new) )(?! (?:an? )?(?:new )?game)|set up)\s+(?:(?:me|us)\s+)?(?:(?:an?|another|new|some)\s+)?|(?:i|we)(?: want| need|(?:'d| would) like)\s+(?:an?|another|new|some)\s+(?!(?:\S+\s+){0,2}games?(?!\p{L}))(?!(?:good|nice|better|cheap|free|fun)\s))`
  + String.raw`(?:(?!(?:of|for|about|with|on|in|at|to|from|and|that|the|this|my|our|your|workout|training|exercise|tv|radio)\s)\S+\s+){0,4}?`
  + String.raw`(?:web ?sites?|sites?|web ?pages?|landing pages?|home ?pages?|web ?apps?|apps?|applications?|games?|dashboards?|(?:browser |chrome )?extensions?|chat ?bots?|bots?|portfolios?|online (?:shops?|stores?)|apis?|cli|programs?|projects?)`
  + String.raw`(?=\s*(?:[.,!?]|$)|\s+(?:for|about|that|which|where|who|with|to|called|named|using|in|like|so|and|please|now|today|from|of|on|selling|showing|similar|i|we)(?!\p{L}))`,
  "iu",
);
const NEW_PROJECT_AR = /^(?:(?:(?:ممكن|فيك|بدي|أريدك|اريدك|أريد|اريد)\s+(?:أن\s+|ان\s+)?)?(?:أنشئ|انشئ|اعمل|إعمل|اصنع|ابن|ابني|سوي|سو|صمم|صمّم|برمج|تنشئ|تعمل|تصنع|تبني|تسوي|تصمم|تبرمج)(?:\s*لي|ي)?\s+|(?:أريد|اريد|بدي)\s+)(?:موقعا?|تطبيقا?|لعبة|برنامجا?|متجرا?|صفحة (?:ويب|هبوط))(?!\p{L})(?!\s+(?:رياض|تدريب|غذائي|دراس|لتخفيف|للدراسة))/u;
// "… in my app": part of a project that is there.
const IN_A_PROJECT = /(?<!\p{L})(?:in|to|for|on)\s+(?:this|the|my|our)\s+(?:current\s+|existing\s+)?(?:app|web ?site|site|project|code|codebase|repo)(?!\p{L})/iu;

// Commands said as they are typed.
const SHELL = /^(?:run\s+)?(?:npm|npx|pnpm|yarn|git|python|node|pip|brew|sudo|docker|cargo)\s+\S/i;
// Carrying on with what the agent just did.
const CARRY_ON = /^(?:yes|yeah|yep|sure|no|nope|ok|okay|continue|carry on|keep going|go on|go ahead|do it|do that|try again|retry|undo(?: (?:it|that))?|again|next|approve|نعم|لا|أكمل|اكمل|كمل|تابع|يلا)(?:[\s,.!]+(?:please|now|then|with it|with that|yes|ok|okay|sure|continue|carry on|keep going|go on|go ahead|do it|do that|do|try again))*[\s.!]*$|^(?:looks? good|(?:use |take |go with )?the (?:first|second|third|last|other) (?:one|option)|what did you (?:change|do))[\s.!?]*$/iu;
// Words for people, and reminders and the like: never code, whatever they are about.
const NOT_CODE = /^(?:remind|make (?:me|us) better|(?:write|draft|create|make|add|send)\s+(?:(?:me|us)\s+)?(?:an?\s+|the\s+)?(?:\S+\s+){0,2}?(?:e-?mails?|letters?|messages?|posts?|poems?|stor(?:y|ies)|essays?|speech|lists?|summary|meetings?|events?|reminders?|qr codes?|accounts?|proposals?|presentations?|invitations?|tweets?|captions?|recipes?|quiz(?:zes)?|articles?|reports?|resumes?|cvs?|cover letters?|pages? (?:about|on))(?=\s*(?:[.,!?]|$)|\s+(?:to|for|about|saying|telling|asking|inviting|that|with|from|on|in|of|and)(?!\p{L}))|(?:write|draft) .*speech)|^(?:اكتب|أرسل|ارسل)\s+(?:لي\s+)?(?:رسالة|إيميل|ايميل|قصيدة|قصة)|\b(?:door|gate|alarm|pin) code\b|\bspeech\b|^set (?:an?|the|another)? ?(?:\S+ )?reminders?\b|^(?:add|put)\b.*\b(?:to|on) (?:my|the|our) (?:\S+ ){0,2}(?:lists?|calendar)[\s.!]*$/iu;
// A gym program, a school project: no software either.
const NOT_SOFTWARE = /^(?:(?:create|make|design|write|start|i need|i want)\s+)(?:\S+\s+){0,4}?(?:gym|workout|training|exercise|fitness|diet|weight|study|school|science|art|history|weeks?|days?|months?)\s+(?:\S+\s+)?(?:programs?|projects?)(?!\p{L})|^(?:create|make|write)\s+(?:(?:me|us)\s+)?a\s+program\s+for\s+(?:the|my|our)\s+(?:wedding|party|event|trip|conference|ceremony)/iu;
// "It still doesn't work", of what the agent just did.
const NOT_RIGHT = /^(?:(?:it|that|this)(?:['’]s| is| still| just)*\s+(?:not work|doesn['’]?t work|does not work|didn['’]?t work|did not work)|try (?:a different|another))/i;

/** "Yes", "approve", "go on": an answer, not a request of its own. */
export const isShortAnswer = (text: string) => CARRY_ON.test(text.trim());

export function voiceTarget(text: string, here: VoicePlace): VoiceTarget {
  const said = text.trim();
  if (ASKS_CHAT.test(said)) return "chat";
  if (ASKS_AGENT.test(said)) return "agent";
  const inAgents = here.mode === "agent";
  if (inAgents && isShortAnswer(said)) return "agent";
  // Quick things only Chats can do.
  if (parseTimer(said) || detectClipboardAction(said) || parseCommand(said).type !== null) return "chat";

  const request = said.replace(POLITE, "");
  // "Add a list of products to my site" is, though.
  if (NOT_CODE.test(request) && (!IN_A_PROJECT.test(request) || !/^(?:add|create|make)\b/i.test(request))) return "chat";
  if (NOT_SOFTWARE.test(request)) return "chat";
  if (inAgents && (isShortAnswer(request) || NOT_RIGHT.test(request))) return "agent";
  const aboutCode = CODE.test(request) || PART.test(request);
  // "Why does this test fail?" about the open project; anything else is a question for Chats.
  if (QUESTION.test(request)) return inAgents && aboutCode && POINTS_HERE.test(request) ? "agent" : "chat";
  if (!IN_A_PROJECT.test(request) && (NEW_PROJECT.test(request) || NEW_PROJECT_AR.test(request))) return "new-project";
  if (SHELL.test(request)) return "agent";
  // "The login button doesn't work", with that project in front of the user.
  if (inAgents && (aboutCode || /^(?:deploy|push|commit)\b/i.test(request))) return "agent";
  if (!WORK.test(request)) return "chat";
  if (CODE.test(request)) return "agent";
  // "Make the header blue" is about the project, if there is one; "change it to green" only when it's in front of the user.
  if (here.project && PART.test(request)) return "agent";
  if (inAgents && /^\S+\s+(?:it|that|this|them)\b/i.test(request)) return "agent";
  // "Fix the login page": said of something there, and not of a document.
  return /^(?:fix|debug|refactor|implement|deploy|أصلح|اصلح|صلح)(?!\p{L})/iu.test(request) && PART.test(request) ? "agent" : "chat";
}
