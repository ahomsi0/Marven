import type { MutableRefObject } from "react";
import type { Message, TokenUsage } from "@/types";
import type { UserProfile } from "@/lib/userProfile";
import { createMessage, getGreeting, zeroUsage, type Setter, type WeatherInfo } from "./chatHelpers";

interface SlashCommandsArgs {
  activeConversationId: string | null;
  userProfile: UserProfile | null | undefined;
  weather: WeatherInfo | null;
  ensureActiveConversation: (firstMessage: string) => string;
  addMessageToConversation: (convId: string, message: Message) => void;
  handleClearChat: () => void;
  handleNewChat: () => void;
  requestToggleWakeWord: () => void;
  toggleSpeech: () => void;
  speakReply: (text: string) => void;
  agentStreamClearMessages: () => void;
  agentStreamInjectAssistantMessage: (content: string) => void;
  agentUsageByConvRef: MutableRefObject<Map<string, TokenUsage>>;
  setAgentTokenUsage: Setter<TokenUsage>;
  loadWorkspaceFiles: () => Promise<void>;
}

/** The `/` commands typed in the chat input and in the agent input. */
export function useSlashCommands({
  activeConversationId,
  userProfile,
  weather,
  ensureActiveConversation,
  addMessageToConversation,
  handleClearChat,
  handleNewChat,
  requestToggleWakeWord,
  toggleSpeech,
  speakReply,
  agentStreamClearMessages,
  agentStreamInjectAssistantMessage,
  agentUsageByConvRef,
  setAgentTokenUsage,
  loadWorkspaceFiles,
}: SlashCommandsArgs) {
  async function handleSlashCommand(cmd: string) {
    switch (cmd) {
      case "/clear":
        handleClearChat();
        break;
      case "/new":
        handleNewChat();
        break;
      case "/help": {
        const helpConvId = ensureActiveConversation("help");
        const helpContent = `## Marven — Quick Reference\n\n**Slash Commands** *(type \`/\` in the input)*\n- \`/clear\` — Clear the current chat\n- \`/new\` — Start a new conversation\n- \`/shortcuts\` — Open shortcuts manager\n- \`/help\` — Show this reference\n- \`/voice\` — Toggle "Hey Marven" wake word\n- \`/speech\` — Toggle text-to-speech\n- \`/briefing\` — Morning briefing\n\n**Agent Workspace**\n- Use **New agent** in the sidebar for file-aware editing.\n- Ask for concrete changes like “add a settings panel” or “refactor this component and update styles.”\n- Open any file on the right to inspect or manually edit it.\n\n**Natural Language Commands**\n- *Time & date:* "what's the time", "what's the date"\n- *Web:* "open youtube", "open github", "open [any site]"\n- *Apps:* "open Chrome", "open Terminal", "open Spotify"\n- *Search:* "search Google for [query]"\n- *System:* "take a screenshot", "lock the screen", "open my downloads"\n- *Clipboard:* "what's in my clipboard", "summarize clipboard", "fix my grammar"\n- *Timers:* "set a timer for 5 minutes", "timer 30 seconds"\n- *Volume:* "volume up", "volume down", "mute", "set volume to 50"\n- *Media:* "play", "next", "previous", "what's playing"\n- *Memory:* "remember that I prefer dark mode"\n- *Screen:* "what's on my screen"`;
        addMessageToConversation(helpConvId, createMessage("assistant", helpContent));
        break;
      }
      case "/voice":
        requestToggleWakeWord();
        break;
      case "/speech":
        toggleSpeech();
        break;
      case "/briefing": {
        const convId = ensureActiveConversation("briefing");
        const tod = getGreeting();
        const name = userProfile?.name;

        // Fetch news
        let newsText = "";
        try {
          const newsRes = await fetch("/api/news");
          const newsData = await newsRes.json();
          if (newsData.headlines?.length > 0) {
            newsText = "\n\n**Top Headlines**\n" + (newsData.headlines as string[]).slice(0, 3).map((h) => `- ${h}`).join("\n");
          }
        } catch { /* skip news if unavailable */ }

        const weatherText = weather ? `\n\n**Weather** — ${weather.temp}°C, ${weather.description} in ${weather.city}.` : "";
        const timeText = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

        const briefingContent = `${tod}${name ? `, ${name}` : ""}. It's ${timeText}.${weatherText}${newsText}`;

        addMessageToConversation(convId, createMessage("assistant", briefingContent));
        speakReply(briefingContent.replace(/\*\*/g, "").replace(/^- /gm, ""));
        break;
      }
    }
  }

  function handleAgentSlashCommand(cmd: string) {
    switch (cmd) {
      case "/clear":
        agentStreamClearMessages();
        if (activeConversationId) {
          agentUsageByConvRef.current.set(activeConversationId, zeroUsage("estimated"));
          setAgentTokenUsage(zeroUsage("estimated"));
        }
        break;
      case "/refresh":
        loadWorkspaceFiles().catch(() => {});
        break;
      case "/help":
        agentStreamInjectAssistantMessage(
          "**Agent Commands**\n\n- `/clear` — clear this conversation\n- `/refresh` — reload the workspace file list\n- `/help` — show this message\n\nType a task like *\"add a dark mode toggle\"* or *\"refactor the auth module\"* and the agent will use tools to read, write, and run commands in your workspace."
        );
        break;
    }
  }

  return { handleSlashCommand, handleAgentSlashCommand };
}
