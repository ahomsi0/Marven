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

const POLITE = /^(?:(?:please|can you|could you|would you|will you|can we|let's|lets|now|ok|okay|so|and|then|i want you to|i need you to)[\s,]+)+/i;
const ASKS_AGENT = /^(?:ask|tell|have|let|get|use)\s+(?:the\s+|my\s+)?(?:coding\s+)?agents?\b|\b(?:in|with|using)\s+(?:the\s+)?agents?\s*(?:mode)?[.!]*$/i;
const ASKS_CHAT = /^(?:in|use)\s+(?:the\s+)?chats?\b|\bin\s+(?:the\s+)?chats?[.!]*$/i;
const QUESTION = /^(?:how|what|what's|whats|why|where|when|which|who|is|are|was|were|does|do|did|should|explain|tell me|describe)\b|^(?:كيف|ما|ماذا|لماذا|ليش|وين|أين|متى|من|هل|شو|اشرح)(?!\p{L})/iu;

// Work on something that is there.
const WORK = word(String.raw`fix|debug|refactor|implement|add|change|edit|update|modify|remove|delete|rename|move|replace|write|create|make|build|compile|run|execute|test|lint|format|install|uninstall|upgrade|commit|push|pull|merge|rebase|revert|deploy|review|clean up|optimi[sz]e|convert|migrate|أصلح|اصلح|صلح|عدل|عدّل|غير|غيّر|أضف|اضف|ضيف|احذف|امسح|اكتب|شغل|شغّل|نفذ|نفّذ|ثبت|ثبّت`);
// Words that hardly mean anything but code.
const CODE = word(String.raw`code|codebase|bugs?|functions?|methods?|components?|modules?|repo|repos|repository|branch|branches|commits?|pull requests?|unit tests?|tests|test suite|linter|lint errors?|type errors?|stack trace|compiler|typescript|javascript|python|react|next ?js|node|css|html|json|sql|regex|api|apis|endpoints?|backend|back end|frontend|front end|database|schema|migrations?|dependenc(?:y|ies)|npm|pnpm|yarn|git|docker|readme|scripts?|servers?|plugins?|project|كود|الكود|مشروع|المشروع|دالة|الدالة|سكربت|السكربت|السيرفر|الخادم|قاعدة البيانات|الاختبارات`);
// Parts of a program or a site, which could also be something else.
const PART = word(String.raw`buttons?|nav ?bar|header|footer|side ?bar|layout|landing page|home ?page|web ?pages?|web ?sites?|sites?|log ?in|sign ?up|apps?|tests?|dark mode|light mode|animations?|files?|folders?|director(?:y|ies)|build|errors?|crash(?:es)?|background|colou?rs?|fonts?|logo|hero|الزر|زر|الصفحة|صفحة|الموقع|التطبيق|الملف|ملف|ملفات|المجلد|مجلد|الخلفية|الخطأ`);
const POINTS_HERE = word(String.raw`this|the|my|our|it|these|those|here|هذا|هذه|هاد|هاي`);

// Something new to build: "make me a landing page for my cafe".
const NEW_PROJECT = new RegExp(
  String.raw`^(?:create|build|make|design|code|develop|generate|start|set up)\s+(?:(?:me|us)\s+)?(?:an?|another|new|some)\s+(?:\S+\s+){0,4}?(?:web ?sites?|sites?|web ?pages?|landing pages?|home ?pages?|web ?apps?|apps?|applications?|games?|dashboards?|(?:browser |chrome )?extensions?|chat ?bots?|bots?|portfolios?|online shops?|apis?|cli|programs?|projects?)(?![\p{L}\p{N}])(?!\s+(?:idea|name|description|plan)s?\b)`,
  "iu",
);
const NEW_PROJECT_AR = /^(?:أنشئ|انشئ|اعمل|إعمل|اصنع|ابن|ابني|سوي|سو|صمم|صمّم|برمج)\s+(?:لي\s+)?(?:موقع|تطبيق|لعبة|صفحة|برنامج|متجر)(?!\p{L})/u;

// Commands said as they are typed.
const SHELL = /^(?:run\s+)?(?:npm|npx|pnpm|yarn|git|python|node|pip|brew|sudo|docker|cargo)\s+\S/i;
// Carrying on with what the agent just did.
const CARRY_ON = /^(?:yes|yeah|yep|sure|no|nope|ok|okay|continue|carry on|keep going|go on|go ahead|do it|do that|try again|retry|undo(?: (?:it|that))?|again|next|approve|نعم|لا|أكمل|اكمل|كمل|تابع|يلا)(?:[\s,.!]+(?:please|now|then|with it|with that))*[\s.!]*$/iu;

export function voiceTarget(text: string, here: VoicePlace): VoiceTarget {
  const said = text.trim();
  if (ASKS_CHAT.test(said)) return "chat";
  if (ASKS_AGENT.test(said)) return "agent";
  const inAgents = here.mode === "agent";
  if (inAgents && CARRY_ON.test(said)) return "agent";
  // Quick things only Chats can do.
  if (parseTimer(said) || detectClipboardAction(said) || parseCommand(said).type !== null) return "chat";

  const request = said.replace(POLITE, "");
  if (QUESTION.test(request)) {
    // "Why does this test fail?" about the open project; anything else is a question for Chats.
    return inAgents && POINTS_HERE.test(request) && (CODE.test(request) || PART.test(request)) ? "agent" : "chat";
  }
  if (NEW_PROJECT.test(request) || NEW_PROJECT_AR.test(request)) return "new-project";
  if (SHELL.test(request)) return "agent";
  if (!WORK.test(request)) return "chat";
  if (CODE.test(request)) return "agent";
  // "Make the header blue" is about the project, if there is one; "change it to green" only when it's in front of the user.
  if ((inAgents || here.project) && PART.test(request)) return "agent";
  if (inAgents && /^\S+\s+(?:it|that|this|them)\b/i.test(request)) return "agent";
  // "Fix the login page": said of something there, and not of a document.
  return /^(?:fix|debug|refactor|implement|deploy|أصلح|اصلح|صلح)(?!\p{L})/iu.test(request) && PART.test(request) ? "agent" : "chat";
}
