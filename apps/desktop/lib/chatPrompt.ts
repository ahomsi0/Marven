// Marven's base system prompt, shared by the main chat and Mini Me.

import { buildScopedMemoryBlock } from "@/lib/memoryHelpers";

export type ScopedMemories = {
  global: string[];
  project: string[];
  conversation: string[];
  legacy: string[];
};

export function buildMemoryContext(memories: ScopedMemories): string {
  const block = buildScopedMemoryBlock({
    global: [...memories.global, ...memories.legacy],
    project: memories.project,
    conversation: memories.conversation,
  });
  return block.trim();
}

function platformName(): "macOS" | "Windows" | "Linux" {
  const platform = typeof navigator === "undefined" ? "" : navigator.platform.toLowerCase();
  return platform.includes("mac") ? "macOS" : platform.includes("win") ? "Windows" : "Linux";
}

/**
 * What the model may say about controlling the computer. The app itself
 * carries out a few exact requests (lib/commandParser.ts) and answers them
 * without the model, so a request that reaches the model has not been done.
 */
function actionsPrompt(platform: string, actions: false | "chat" | "mini-me"): string {
  const honest = "You can't open apps, control the computer, save memories or set timers yourself, and nothing the user asks for here has been done for them. Never say you did, or are doing, something like that.";
  if (!actions) return honest;
  const able = [
    `"open Spotify" (well-known apps and websites)`,
    `"search Google for …"`,
    `"set a timer for 10 minutes"`,
    ...(actions === "chat" ? [`"what's the weather"`, `"remember that …"`] : []),
    ...(platform === "macOS" ? [`"volume up"`, `"next song"`, `"take a screenshot"`, `"lock the screen"`, `"battery"`] : []),
  ].join(", ");
  return `${honest} The app does a few things on its own when a message is exactly that request: ${able}. If the user wants one of those in other words, tell them what to type. For anything else on their computer, say you can't do it from this chat and explain how they can.`;
}

export function buildSystemPrompt(
  name: string | null,
  memories: ScopedMemories,
  options: {
    now?: Date;
    platform?: "macOS" | "Windows" | "Linux";
    /** Off when a custom system prompt is set, which turns the app's own commands off. */
    actions?: false | "chat" | "mini-me";
  } = {},
): string {
  const { now = new Date(), platform = platformName(), actions = "chat" } = options;
  const dateStr = now.toLocaleDateString([], { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  const timeStr = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  let prompt = `You are Marven, an AI assistant in a desktop app on the user's computer, which runs ${platform}. You are intelligent, precise, and occasionally witty. Keep answers concise.`;
  prompt += `\n\n${actionsPrompt(platform, actions)}`;
  prompt += `\n\nCurrent date and time: ${dateStr}, ${timeStr}. Always use this for any date/time questions — never rely on your training data for the current date or time.`;
  if (name) prompt += `\n\nThe user's name is ${name}. Address them by name occasionally.`;
  const memoryBlock = buildMemoryContext(memories);
  if (memoryBlock) prompt += `\n\n${memoryBlock}`;
  return prompt;
}
