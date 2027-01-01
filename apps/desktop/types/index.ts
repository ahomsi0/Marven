export type MessageRole = "user" | "assistant";
export type AIProvider = "groq" | "ollama" | "nim" | "openrouter" | "openai" | "anthropic" | "lmstudio" | "llamaserver" | "claudecode";
export type ConversationMode = "chat" | "agent";
export type AgentSafetyProfile = "read-only" | "ask-before-write" | "trusted";

export interface DocAttachment {
  name: string;
  text: string;      // extracted full text
  mimeType: string;  // "application/pdf" or docx MIME
}

export interface Message {
  id: string;
  role: MessageRole;
  content: string;
  timestamp: Date;
  isStreaming?: boolean;
  attachments?: ImageAttachment[];
  docs?: DocAttachment[];
  /** Assistant replies: the provider and model that wrote it (absent on older messages). */
  provider?: AIProvider;
  model?: string;
  /**
   * Set on a notice that a reply failed, with what would help: another key,
   * another model, or trying again. It isn't part of what the model is sent.
   */
  error?: MessageErrorKind;
  /**
   * User messages that were edited or retried keep every version here (see
   * lib/messageVersions.ts). The visible thread is always the active version.
   */
  versions?: MessageVersion[];
  activeVersion?: number;
}

export type MessageErrorKind = "key" | "model" | "other";

/** One version of a user message plus the conversation that followed it. */
export interface MessageVersion {
  content: string;
  attachments?: ImageAttachment[];
  docs?: DocAttachment[];
  /** A Date in memory; an ISO string once it has been through JSON storage. */
  timestamp: Date | string;
  /** Messages after this version. Empty for the active version — the live thread holds those. */
  replies: Message[];
}

export interface ImageAttachment {
  base64: string;     // full data URL e.g. "data:image/png;base64,..."
  mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  name: string;       // original filename e.g. "screenshot.png"
}

export interface MCPServer {
  id: string;         // uuid generated on creation
  name: string;       // user label e.g. "filesystem"
  command: string;    // full shell command e.g. "npx @modelcontextprotocol/server-filesystem ~/"
  enabled: boolean;
  /** Explicit user trust acknowledgement for starting the local process. */
  trusted?: boolean;
}

export interface PromptTemplate {
  id: string;
  trigger: string;    // slash keyword e.g. "review" → accessible as /review
  prompt: string;     // text that fills the input on selection
  label?: string;     // display name in slash menu (falls back to trigger)
}

export interface OllamaModel {
  name: string;
  // size in bytes, returned by Ollama's /api/tags
  size: number;
}

/** A single turn in the conversation history sent to the AI */
export interface HistoryMessage {
  role: MessageRole;
  content: string;
  attachments?: ImageAttachment[];
  docs?: DocAttachment[];
}

export interface ChatRequest {
  messages: HistoryMessage[];
  model: string;
  provider?: AIProvider;
  systemPrompt?: string;
  /** Run local system commands for this turn. The server treats a missing value as false. */
  allowCommands?: boolean;
  /** The text the user typed (no attached documents) — the only text parsed for commands. */
  commandText?: string;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  source?: "actual" | "estimated";
  /** Size of the latest prompt the model saw: how full its context is. */
  contextTokens?: number;
  /** Cost in USD so far, when every call's price was known. */
  costUsd?: number;
}

export interface ChatResponse {
  reply: string;
  /** The server answered with an error, and `reply` says what went wrong. */
  failed?: boolean;
  commandExecuted?: boolean;
  usage?: TokenUsage;
}

export interface WorkspaceFile {
  path: string;
  name: string;
  type?: "file" | "folder";
}

export interface AgentWriteFile {
  path: string;
  content: string;
  summary?: string;
}

export interface AgentResponse {
  reply: string;
  files: AgentWriteFile[];
  inspectedFiles?: string[];
}

export interface ParsedCommand {
  type:
    | "open-website"
    | "open-app"
    | "google-search"
    | "get-time"
    | "get-date"
    | "take-screenshot"
    | "lock-screen"
    | "open-downloads"
    | "volume-up"
    | "volume-down"
    | "volume-mute"
    | "volume-unmute"
    | "set-volume"
    | "media-play-pause"
    | "media-next"
    | "media-previous"
    | "media-what-playing"
    | "get-weather"
    | "get-battery"
    | "remember"
    | null;
  payload: string;
}

export interface CustomShortcut {
  trigger: string;
  url: string;
  label?: string;
}

export interface Conversation {
  id: string;
  name: string;
  mode?: ConversationMode;
  messages: Message[];
  createdAt: string; // ISO string for localStorage serialization
  updatedAt: string;
  provider?: AIProvider;
  model?: string;
  pinned?: boolean;
  systemPrompt?: string;
  workspaceRoot?: string;   // agent mode: which folder is open in this conversation
  origin?: "mini-me";       // brought over from Mini Me by itself, not opened by the user
  folderId?: string | null; // user-defined grouping label; null/undefined = no folder
  tokenUsage?: TokenUsage;
}

export interface ConversationFolder {
  id: string;
  name: string;
  origin?: "mini-me"; // made for what comes over from Mini Me
  createdAt: string;
}

// ─── Agent tool-use loop types ────────────────────────────────────────────────

// JSON-Schema-shaped property definition. Loose intentionally — providers
// accept any subset of JSON Schema in their function-call descriptors and
// we want to be able to describe nested objects/arrays for tools like
// apply_patch without inventing a brand-new type system.
export interface ToolPropertyDef {
  type: "string" | "number" | "boolean" | "array" | "object";
  description?: string;
  enum?: string[];
  items?: ToolPropertyDef | { type: "object"; properties: Record<string, ToolPropertyDef>; required?: string[] };
  properties?: Record<string, ToolPropertyDef>;
  required?: string[];
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, ToolPropertyDef>;
    required: string[];
  };
}

/** A message inside the running tool-use loop (not the same as HistoryMessage) */
export type InternalMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string; attachments?: ImageAttachment[] }
  | { role: "assistant"; content: string }
  | { role: "assistant_tool_call"; callId: string; tool: string; args: Record<string, unknown> }
  | { role: "tool_result"; callId: string; content: string };

// ─── Agent browsing ───────────────────────────────────────────────────────────

export type BrowserToolName =
  | "browser_open" | "browser_history" | "browser_read" | "browser_screenshot" | "browser_tabs"
  | "browser_wait" | "browser_scroll" | "browser_click" | "browser_type" | "browser_press" | "browser_select";

export type BrowserActionKind =
  | "open" | "history" | "read" | "screenshot" | "tabs" | "wait" | "scroll" | "click" | "type" | "press" | "select";

/** One browser tool call on its way from the loop to the main process. */
export interface BrowserAction {
  tool: BrowserToolName;
  /** The model's arguments, unchecked (main validates them). */
  args: Record<string, unknown>;
  /** Hosts the user let the agent act on, for this call. */
  approvedHosts: string[];
  /** The user approved submitting the form this action submits. */
  approvedSubmit: boolean;
  /** The target of the last approval the user gave for this call; a submit approval counts only for that element. */
  approvedTarget?: string;
  canSeeImages: boolean;
}

/** What an approval card shows for a browser action. `target` and `fields` come from the page. */
export interface BrowserApprovalPreview {
  kind: "site" | "submit";
  host: string;
  action: BrowserActionKind;
  target: string;
  fields?: Array<{ name: string; value: string }>;
}

export type BrowserResult =
  | { kind: "ok"; text: string; image?: ImageAttachment }
  | { kind: "needs_approval"; approval: BrowserApprovalPreview }
  | { kind: "error"; text: string };

/** How far an approval reaches: this call, this site, or this exact command, the last two until the run ends. */
export type ApprovalScope = "once" | "site" | "run";

export type AgentEventType =
  | "tool_call"
  | "tool_result"
  | "tool_progress"
  | "pending_approval"
  | "browser_action"
  | "checkpoint"
  | "text_delta"
  | "text_retract"
  | "usage"
  | "model_fallback"
  | "notice"
  | "done"
  | "error";

export type AgentEvent =
  | { type: "tool_call"; callId: string; tool: string; args: Record<string, unknown> }
  | { type: "tool_result"; callId: string; output: string; truncated: boolean; blocked?: "read-only" }
  | { type: "tool_progress"; callId: string; chunk: string }
  | { type: "pending_approval"; callId: string; tool: string; args: Record<string, unknown>; preview?: WritePreview; browser?: BrowserApprovalPreview }
  | { type: "browser_action"; callId: string; runId: string; action: BrowserAction }
  | { type: "checkpoint"; path: string }
  | { type: "text_delta"; delta: string }
  /** Remove the last `chars` characters of streamed text (narration before a tool call, or a retried reply). */
  | { type: "text_retract"; chars: number }
  /** Real token counts for one model call, as the provider reported them. `model` is "provider/model". */
  | { type: "usage"; model: string; inputTokens: number; outputTokens: number; cacheReadTokens?: number; cacheWriteTokens?: number }
  | { type: "model_fallback"; from: string; to: string; reason: string }
  /** Something the user should know about this run, e.g. a connector that isn't available. */
  | { type: "notice"; message: string }
  | { type: "done"; toolCallCount: number }
  | { type: "error"; code: string; message: string; suggestions?: string[] };

export interface WorkspaceSession {
  root: string;
  name: string;
}

/** A message in the agent conversation panel */
export interface AgentMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls?: ToolCallState[];
  attachments?: ImageAttachment[];
  isSummary?: true;
}

/** Per-tool-call UI state rendered by ToolCallCard */
export interface ToolCallState {
  callId: string;
  tool: string;
  args: Record<string, unknown>;
  status: "pending" | "running" | "awaiting_approval" | "done" | "error" | "rejected";
  output?: string;
  liveOutput?: string;
  preview?: WritePreview;
  browserApproval?: BrowserApprovalPreview;
  /** Refused without asking, because the folder is read-only. */
  blocked?: "read-only";
}

export interface DiffEntry {
  path: string;
  before: string | null;
  after: string | null;
}

export interface WritePreview {
  path: string;
  before: string;
  after: string;
  diff: string; // unified diff string produced by createPatch()
}

export type EditorTab =
  | { kind: "file"; path: string; scrollTop?: number }
  | { kind: "settings" }
  | { kind: "preview"; url: string }
  | { kind: "rest"; requestId: string };

export interface RestHeader {
  key: string;
  value: string;
  enabled: boolean;
}

export type RestMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";

export interface RestRequest {
  id: string;
  name: string;
  method: RestMethod;
  url: string;
  headers: RestHeader[];
  body: string;
  bodyType: "none" | "json" | "text" | "form";
  savedAt?: string; // ISO string
}

export interface RestCollection {
  id: string;
  name: string;
  requests: RestRequest[];
}

// ── LSP types ────────────────────────────────────────────────────────────────
export type LspEnsureStatus = "ready" | "installing" | "failed";
export interface LspEnsureResult {
  status: LspEnsureStatus;
  error?: string;
}
export interface LspOpenSessionOpts {
  languageId: string;
  filePath: string;
  workspaceRoot: string;
  text?: string;
}
export interface LspNotification {
  languageId: string;
  method: string;
  params: unknown;
}
export interface LspStatusEvent {
  kind: "install" | "server-exit" | "stderr";
  languageId: string;
  state?: "installing" | "installed" | "install-failed";
  code?: number | null;
  signal?: string | null;
  text?: string;
  error?: string;
}
export interface LspPosition { line: number; character: number; }
export interface LspRange { start: LspPosition; end: LspPosition; }
export interface LspTextEdit { range: LspRange; newText: string; }
export interface LspWorkspaceEdit {
  changes?: Record<string, LspTextEdit[]>;
  documentChanges?: Array<{ textDocument: { uri: string; version: number | null }; edits: LspTextEdit[] }>;
}

/** Flattened LSP diagnostic for the Problems panel */
export interface EditorProblem {
  path: string;
  line: number;
  column: number;
  message: string;
  severity: "error" | "warning" | "info";
}


// Codebase indexing
export interface Chunk {
  path: string;
  startLine: number;
  endLine: number;
  text: string;
}
export interface SearchResult {
  path: string;
  startLine: number;
  endLine: number;
  text: string;
  distance: number;
}
export interface IndexStats {
  fileCount: number;
  chunkCount: number;
  dbSizeBytes: number;
}
export interface IndexProgress {
  filesDone: number;
  filesTotal: number;
  chunksDone: number;
}

/** Body for POST /api/completion/inline */
export interface InlineCompletionRequest {
  prefix: string;
  suffix: string;
  filePath: string;
  languageId: string;
  provider: AIProvider;
  model: string;
}

/** Response from POST /api/completion/inline */
export interface InlineCompletionResponse {
  completion: string;
}

// @-mention context injection
export type {
  Mention,
  MentionKind,
  FileMention,
  FolderMention,
  CodebaseMention,
  WebMention,
  ResolvedMention,
} from "@/lib/mentions/types";
