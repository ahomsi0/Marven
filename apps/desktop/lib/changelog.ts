export type ChangeTag = "new" | "fix" | "imp";

export interface ChangeItem {
  tag: ChangeTag;
  label: string;
}

export interface Release {
  version: string;
  items: ChangeItem[];
}

export const CHANGELOG: Release[] = [
  {
    version: "2.40.0",
    items: [
      { tag: "new", label: "The voice pill shows what Marven is doing and which step he is on, and asks before running something: say \"approve\" or \"deny\"" },
      { tag: "new", label: "Asking by voice, or asking Mini Me, lets you pick the model first. Turn it off in Settings → Voice" },
      { tag: "fix", label: "Your own wake words work when they are heard a little differently, like \"Jovis\" for \"Jarvis\"" },
      { tag: "imp", label: "Larger logo in the app icon, and a slightly lighter sidebar" },
    ],
  },
  {
    version: "2.39.1",
    items: [
      { tag: "fix", label: "Marven answers only when you call him, not whenever somebody talks" },
      { tag: "new", label: "Add several wake words of your own, in Settings → Voice" },
      { tag: "fix", label: "What you say goes to Chats or Agents, whichever it is for, and \"build me a website\" gets its own project folder" },
      { tag: "fix", label: "The microphone list shows the names of your microphones" },
    ],
  },
  {
    version: "2.39.0",
    items: [
      { tag: "new", label: "Choose which microphone Marven and Mini Me use, in Settings → Voice" },
      { tag: "new", label: "Test whether Marven hears you: it says what it heard, or what is wrong with the microphone" },
      { tag: "fix", label: "\"Hey Marven\" starts again by itself when you plug your microphone back in, and follows the system's default microphone" },
    ],
  },
  {
    version: "2.38.0",
    items: [
      { tag: "new", label: "On Windows, \"Hey Marven\" shows a small pill at the top of the screen while you're in another app: listening, thinking, then the answer" },
      { tag: "fix", label: "Quitting Marven during a voice request always closes it" },
    ],
  },
  {
    version: "2.37.0",
    items: [
      { tag: "new", label: "Sites Mini Me builds show up in Agents, and your chats with him in Chats, by themselves" },
      { tag: "imp", label: "The button that hides the sidebar sits in the title bar, apart from Chats and Agents" },
      { tag: "imp", label: "On Windows, updates install quietly and Marven opens again by itself, from the next update on" },
    ],
  },
  {
    version: "2.36.0",
    items: [
      { tag: "new", label: "A new look everywhere: calmer colours, clearer text, new icons and a flat logo" },
      { tag: "new", label: "Copy, Edit, Try again and Read aloud sit in a row below each message" },
      { tag: "new", label: "An empty chat opens on a start screen with ways to begin" },
      { tag: "new", label: "Mini Me's box shows waiting agents, quick jobs and timers, and timers survive a restart" },
      { tag: "fix", label: "Opening another agent chat asks before stopping an agent that is working" },
      { tag: "fix", label: "You can undo an edit to an agent message" },
    ],
  },
  {
    version: "2.35.1",
    items: [
      { tag: "fix", label: "The Marven logo in Settings is no longer squashed" },
      { tag: "imp", label: "The Settings menu scrolls without showing a scroll bar" },
      { tag: "fix", label: "On Windows and Linux, hints say Ctrl instead of the Mac's ⌘ key, such as Ctrl+Enter to save" },
    ],
  },
  {
    version: "2.35.0",
    items: [
      { tag: "new", label: "While an update downloads, Marven says which version it is and about how long is left, going by your connection right now" },
      { tag: "fix", label: "If the connection drops during an update, Marven says it's waiting for the internet" },
      { tag: "fix", label: "Updated a library Marven uses to read update details, which had a security problem" },
    ],
  },
  {
    version: "2.34.0",
    items: [
      { tag: "imp", label: "Marven takes about a third of the space on a Mac, the download is less than half the size, and it opens faster" },
      { tag: "fix", label: "PDFs you attach can be read again. One without any text, such as a scan, now says so" },
      { tag: "fix", label: "Code search works in the installed app" },
      { tag: "imp", label: "Opening a folder no longer downloads the code search model by itself. Settings says when it's missing, and Reindex now gets it" },
      { tag: "new", label: "Send the agent more messages while it works; they wait their turn" },
      { tag: "new", label: "Allow a command for the whole run instead of approving it every time" },
      { tag: "new", label: "Choose how agents look, in setup or in Settings: Hybrid, with files beside the conversation, or Chat first" },
      { tag: "imp", label: "Editor, Changes and Terminal are icons now, so the agent's top bar is shorter" },
      { tag: "fix", label: "The token details box fits inside the window" },
    ],
  },
  {
    version: "2.33.0",
    items: [
      { tag: "new", label: "The agent can run on your own Claude Code. Turn on “Your Claude Code” in Settings, then pick it from the agent's model list. Marven still asks before every change" },
      { tag: "new", label: "On bigger jobs, the agent keeps a task list you can follow above the message box" },
      { tag: "imp", label: "The agent no longer stops after 20 steps. It pauses at 200, or sooner if it's going in circles" },
      { tag: "imp", label: "When the connection drops, the agent tries again before giving up" },
      { tag: "imp", label: "When a Groq limit is used up, Marven says which one and when you can try again" },
      { tag: "fix", label: "The agent no longer asks you to approve edits that change nothing" },
    ],
  },
  {
    version: "2.32.1",
    items: [
      { tag: "fix", label: "Stop cancels speech that is still loading, and Mini Me's bubble stays open until it has finished talking" },
      { tag: "fix", label: "“Hey Marven” keeps working after you talk over Mini Me, and the microphone no longer opens at every launch" },
      { tag: "new", label: "A dot beside your name shows when an update is ready. Restarting to update asks about unsaved files first" },
      { tag: "imp", label: "Long chats stay fast while a reply is coming in" },
      { tag: "fix", label: "An error in one message or panel no longer takes down the whole window" },
      { tag: "fix", label: "Linux has minimise, maximise and close buttons, and tools started by Marven are found on Windows" },
      { tag: "imp", label: "Clearing browsing data asks first" },
      { tag: "imp", label: "The agent workspace's panels are available in Arabic" },
    ],
  },
  {
    version: "2.32.0",
    items: [
      { tag: "new", label: "Undo a delete: chats, agents, folders, project files, memories, templates, shortcuts, connectors and bookmarks" },
      { tag: "new", label: "Switch between chats and agents with one click, using the two icons beside the logo" },
      { tag: "imp", label: "Keep typing while a reply is coming; Enter queues your message. Unsent text stays with its conversation" },
      { tag: "imp", label: "When a reply fails, Marven says why and lets you try again or change the model" },
      { tag: "imp", label: "Settings are split into smaller pages with a search field, and half-filled forms are kept when you close them" },
      { tag: "imp", label: "Code in replies shows its language, colours and a Copy button" },
      { tag: "fix", label: "The file list, editor and conversation fit the window, even a narrow one" },
      { tag: "fix", label: "Reindex now works again, and says why indexing failed" },
      { tag: "fix", label: "Fixes for the @ menu, the Git panel, and Settings losing what you had just typed" },
    ],
  },
  {
    version: "2.31.0",
    items: [
      { tag: "imp", label: "The agent waits for your approval for as long as you need, and tells you when it's waiting" },
      { tag: "new", label: "Choose what the agent may do in each folder, beside the message box: Read only, Ask before changes or Full access" },
      { tag: "imp", label: "When a read-only folder stops a request, Marven says so and can allow edits and carry on" },
      { tag: "new", label: "Add an API key during setup. Marven checks that it works before saving it" },
      { tag: "fix", label: "Setup finds LM Studio, and Marven starts with the AI you set up" },
      { tag: "fix", label: "Setup and the About page say exactly where your messages go" },
    ],
  },
  {
    version: "2.30.0",
    items: [
      { tag: "fix", label: "The light theme is readable: code, links, tables, added lines and buttons, and faint text is stronger in every theme" },
      { tag: "new", label: "Follow the system's light or dark setting: Settings → General → Appearance" },
      { tag: "new", label: "Marven asks before it takes a picture of your screen, and before the agent opens a new website" },
      { tag: "fix", label: "The agent's commits and code search leave out what your ignore files list, in every folder" },
      { tag: "fix", label: "Approvals show the whole command, and changes that arrive cut off are refused" },
      { tag: "imp", label: "Connectors start with Marven and show whether they're connected, why not, and a Connect button" },
      { tag: "imp", label: "The agent remembers what it did earlier in a thread, sees the end of long command output, and keeps its answers" },
      { tag: "fix", label: "Documents you attached stay available for follow-up questions" },
      { tag: "fix", label: "Every shortcut in Settings → Keyboard works after you change it" },
      { tag: "imp", label: "Works with the keyboard and screen readers: menus, folders, tabs, Settings, replies and approvals" },
      { tag: "fix", label: "On Windows, connectors and agent commands with quotes in them now run" },
    ],
  },
  {
    version: "2.29.0",
    items: [
      { tag: "fix", label: "Saving a file no longer loses work: failed saves stay unsaved and say why, and Marven asks before replacing a file that changed on disk" },
      { tag: "fix", label: "Closing a tab or opening another folder asks about unsaved edits first, and restored tabs show the file as it is now" },
      { tag: "fix", label: "A damaged settings file is restored from a copy, so your API keys aren't lost" },
      { tag: "imp", label: "Agent threads are stored with your chats on disk, so long ones no longer disappear when browser storage is full" },
      { tag: "new", label: "Undo after clearing a chat or agent thread, and \"/\" then Enter no longer clears it" },
      { tag: "new", label: "Replace all shows what will change before it does, and can be undone" },
      { tag: "imp", label: "⌘R no longer reloads Marven; with the in-app browser open on a Mac, it reloads the page" },
      { tag: "new", label: "Chat through your own installed Claude Code: turn it on in Settings → AI Backends (off by default)" },
    ],
  },
  {
    version: "2.28.0",
    items: [
      { tag: "new", label: "Push-to-talk: hold the mic button to talk and let go to send, or pick a key to hold in Settings → General → Voice" },
      { tag: "new", label: "Speak to Marven in Arabic: choose Voice language in Settings, and \"هاي مارفن\" wakes it too" },
      { tag: "new", label: "Review each agent turn as one diff and undo the whole turn; undo again to step further back, even after restarting Marven" },
      { tag: "imp", label: "Replies are read aloud with the system's own voices on Windows and Linux" },
      { tag: "imp", label: "Releases can now be signed and notarized as soon as signing certificates are added" },
    ],
  },
  {
    version: "2.27.0",
    items: [
      { tag: "imp", label: "\"Hey Marven\" now tells speech from other sound, so a TV, music or a fan no longer keeps it busy: less CPU and battery, and fewer false wakes" },
    ],
  },
  {
    version: "2.26.0",
    items: [
      { tag: "new", label: "When auto-verify finds a failing test, lint or build after the agent's changes, the agent gets the failure and fixes it — up to 2 tries (Settings → General)" },
      { tag: "imp", label: "API keys are protected with the system's newer encryption; keys you've saved keep working" },
    ],
  },
  {
    version: "2.25.0",
    items: [
      { tag: "imp", label: "Agent runs with Claude cost less and respond faster: the parts of each request Claude has already seen are reused from its cache" },
    ],
  },
  {
    version: "2.24.0",
    items: [
      { tag: "new", label: "Back up all your chats, agent threads, folders, memories, templates and connectors to one file, and restore them, in Settings → General → Your data" },
      { tag: "imp", label: "Restoring a backup only adds: nothing you have now is deleted, and the newer copy of a chat wins" },
      { tag: "new", label: "Deleting a chat or a folder asks first" },
    ],
  },
  {
    version: "2.23.0",
    items: [
      { tag: "imp", label: "Agent token usage is the real count from your provider, not an estimate" },
      { tag: "new", label: "With Claude models, the usage indicator shows what a conversation has cost" },
      { tag: "imp", label: "The context ring shows how full the model's context really is" },
      { tag: "fix", label: "The agent trims old history by real tokens, so it keeps more when it can and less when it must" },
    ],
  },
  {
    version: "2.22.0",
    items: [
      { tag: "new", label: "Agent replies appear as they're written, with every provider, instead of all at once at the end" },
      { tag: "imp", label: "What the agent says before using a tool is cleared once the tool runs, so only its real answer stays" },
    ],
  },
  {
    version: "2.21.0",
    items: [
      { tag: "imp", label: "Marven now runs on Electron 45, a supported version that keeps getting security fixes" },
      { tag: "imp", label: "Chat storage uses a newer database engine that works the same in every build" },
      { tag: "fix", label: "Mini Me can read your clipboard again" },
      { tag: "imp", label: "Open Folder starts where you last opened a folder" },
      { tag: "new", label: "When a system notification can't be shown, Marven bounces its Dock icon (or flashes its taskbar button) so finished tasks aren't missed" },
      { tag: "imp", label: "Requires macOS 13 (Ventura) or later" },
    ],
  },
  {
    version: "2.20.2",
    items: [
      { tag: "fix", label: "The agent remembers the files it read on long tasks, instead of losing them as the conversation grows, and keeps much more with Claude, OpenAI, NIM and OpenRouter" },
      { tag: "fix", label: "With a local model (Ollama, LM Studio or llama-server), summarising a conversation and inline edits now run on that model instead of being sent to Groq" },
      { tag: "new", label: "Inline edit works with Ollama" },
      { tag: "fix", label: "The agent no longer stops early when it says it is not done yet" },
      { tag: "fix", label: "Stop really stops the agent: it cancels the model's reply, ends a running command and turns down a waiting approval straight away" },
      { tag: "fix", label: "Security update for a component used by the updater" },
      { tag: "fix", label: "Another program can no longer pose as Marven's local server, and Marven's window only takes orders from its own pages" },
      { tag: "fix", label: "Apps you open with \"open…\" and helper tools no longer receive your API keys" },
      { tag: "new", label: "Adding a connector (MCP server) asks you to confirm the command it runs" },
      { tag: "fix", label: "Web pages the agent reads are marked as outside content, and Git commits leave out new .env and key files" },
      { tag: "fix", label: "Plan mode really waits for your approval before changing anything" },
      { tag: "imp", label: "The agent keeps earlier summaries on long threads, sticks with the backup model after a switch, and recovers when a request is too long" },
      { tag: "fix", label: "Agent search covers every kind of text file, and search works on Windows" },
      { tag: "fix", label: "Connectors with nested options work with every provider" },
      { tag: "imp", label: "The two \"ask before\" safety settings, which did the same thing, are now one with a clear name" },
      { tag: "fix", label: "\"Hey Marven\" hears your whole command, even with a pause in it, and doesn't miss its first words" },
      { tag: "fix", label: "\"Hey Marven, stop\" stops a reply in progress, and Mini Me no longer wakes up to Marven's own voice" },
      { tag: "fix", label: "The wake word copes with noisy rooms and unplugged microphones, and says so when the microphone is blocked" },
      { tag: "fix", label: "PDF previews show the document instead of a blank page" },
      { tag: "fix", label: "Code intelligence starts on Windows" },
      { tag: "fix", label: "\"What's on my screen\" asks for Screen Recording permission instead of describing an empty desktop" },
      { tag: "imp", label: "Weather knows every condition and uses °F where you'd expect it" },
      { tag: "fix", label: "Saved index exclusions apply after a restart, and big chat edits are saved before Marven quits" },
    ],
  },
  {
    version: "2.20.1",
    items: [
      { tag: "fix", label: "Conversations no longer go missing: a chat you start while Marven is loading is kept, and one copy of your history can no longer erase chats saved by another" },
      { tag: "fix", label: "A reply cut off when Marven closed is kept as far as it got, instead of spinning forever or vanishing" },
      { tag: "new", label: "Quitting with unsaved files open asks first, so edits aren't lost" },
      { tag: "fix", label: "Settings changed quickly one after another are all saved" },
      { tag: "imp", label: "Long replies no longer slow Marven down while they stream in" },
      { tag: "imp", label: "If a window crashes, Marven reloads it instead of leaving a blank screen, and checks for updates every few hours" },
      { tag: "fix", label: "Saving chats to disk works in the installed app on every system" },
      { tag: "fix", label: "Security update for a component used by voice input" },
    ],
  },
  {
    version: "2.20.0",
    items: [
      { tag: "new", label: "A Profile page in Settings: choose the name Marven calls you and your picture: your initial on a colour, your Mini Me's face, or a photo of your own" },
      { tag: "new", label: "Your picture shows in the sidebar card straight away, and Profile is first in the card's menu" },
      { tag: "imp", label: "Photos are cropped to a square and kept small, on your computer only" },
    ],
  },
  {
    version: "2.19.1",
    items: [
      { tag: "new", label: "Mini Me builds websites and small apps: ask for one and he makes it in its own project folder, then ask for changes (\"make the background red\", \"add a contact section\") and he edits that same project" },
      { tag: "new", label: "No buttons to click: he just does it, and anything you ask while he works waits its turn, with several changes done in one go. Say \"no, make a new one\", \"just tell me\" or \"stop\" to change course" },
      { tag: "new", label: "A live preview docked beside Mini Me's bubble shows the site as he builds it, with buttons to open it in your browser, in Marven or in its folder; \"show me the preview of…\" opens any project you name" },
      { tag: "new", label: "Open in Marven picks up the project's one Agent conversation, with everything Mini Me did on it" },
      { tag: "new", label: "Mini Me looks up at a thought cloud while he thinks, and swipes a paint roller while he builds" },
      { tag: "new", label: "Mini Me on Linux: click, drag and type to him on Wayland too" },
      { tag: "new", label: "Mini Me can fall back to the Dock when you drop him somewhere else, and comes back onto the Dock when Marven starts" },
      { tag: "imp", label: "The sidebar footer is a profile card with your name and the model you're on, and a shorter menu behind its gear" },
      { tag: "imp", label: "Opening a built website is easy to find, and Open in browser works for pages on your computer" },
      { tag: "fix", label: "HTML previews no longer come up blank" },
      { tag: "fix", label: "The file tree fills in after you open a folder" },
      { tag: "fix", label: "In a narrow Agent panel, the Send button stays visible, the model menu stays on screen and the model name no longer covers the Lite badge" },
    ],
  },
  {
    version: "2.18.0",
    items: [
      { tag: "new", label: "Mini Me: a pixel-art mini you that lives above the Dock. Click it or press ⌘⇧Space and tell it what to do; it answers in a speech bubble (and out loud if you like), opens apps and sites, sets timers and reads your clipboard" },
      { tag: "new", label: "Mini Me walks, looks around, sits when you leave it alone and naps after a while; drag it anywhere, double-click to send it home, or say \"Hey Marven\" while it's on screen" },
      { tag: "new", label: "A Mini Me page in Settings: three hand-drawn art styles with hair styles, colours, glasses and a beard, a live animated preview, plus activity level, walk speed, size, nap timer, personality and shortcut" },
      { tag: "new", label: "Jobs that need your files, the terminal or the browser open in a new Agent chat with your request filled in, so the Agent's approvals still apply" },
      { tag: "imp", label: "Custom dropdowns throughout Settings" },
      { tag: "fix", label: "Spoken replies are no longer read out twice" },
      { tag: "fix", label: "Closing the main window on Windows and Linux quits Marven" },
    ],
  },
  {
    version: "2.17.0",
    items: [
      { tag: "new", label: "Two editor layouts, switched from the top bar: the editor with the agent chat beside it, or the editor on its own" },
      { tag: "new", label: "The terminal opens under the editor and Changes opens in the editor area, so neither closes your files; a status bar under the editor brings the terminal and problems back any time" },
      { tag: "imp", label: "The editor reads like one: normal line spacing without word wrapping, a faint current line, file icons on tabs and clearer breadcrumbs" },
      { tag: "imp", label: "Sharper buttons, cards and menus throughout, quieter message actions, and a clearer Chats / Agents switcher" },
      { tag: "imp", label: "Read only now explains what it means and lets you allow edits, and Files is renamed Editor" },
      { tag: "fix", label: "Previewing an HTML file loads its stylesheets, scripts and images" },
    ],
  },
  {
    version: "2.16.0",
    items: [
      { tag: "new", label: "Terminal settings: pick a colour theme, font, font size and cursor style in Settings → Terminal, or open it from the command palette" },
      { tag: "new", label: "Claude Fable 5.2, Opus 5.5, Sonnet 5.5 and Haiku 5.5, with Sonnet 5.5 as the default" },
      { tag: "imp", label: "Every cloud provider is updated to its current models; Groq now defaults to gpt-oss-120b, and NVIDIA and OpenRouter list their live models" },
      { tag: "imp", label: "Tidier sidebar, a single-card agent composer, and workspace panels driven from the top bar" },
      { tag: "imp", label: "The built-in terminal shows coloured output on macOS, and theme changes reach the open terminal and editor straight away" },
      { tag: "imp", label: "Only Marven itself can use its local API now; other programs on your computer are turned away, and API keys and app tokens are kept out of the terminal, agent commands and MCP servers" },
      { tag: "fix", label: "Models that providers shut down are gone from the pickers, which also fixes screenshots sent to Groq" },
    ],
  },
  {
    version: "2.15.0",
    items: [
      { tag: "new", label: "The agent can use the in-app browser — it opens pages in tabs of its own, reads them, clicks, types and scrolls while you watch in the side panel. Turn it on in Settings → General → \"Let the agent use the browser\"" },
      { tag: "new", label: "You stay in control: the agent asks before acting on each new site and before every form it submits, shows what would be sent, and you can Take over or Stop at any time" },
      { tag: "new", label: "The browser panel now opens in agent mode too, with a strip showing what the agent is doing" },
      { tag: "imp", label: "Safety built in: the agent never types passwords, card numbers or one-time codes, never downloads or uploads files, stays off your local network and Marven itself, and treats page text as data, not instructions" },
      { tag: "imp", label: "After you deny an action, the agent stops and asks what you'd like instead of looking for another way round" },
    ],
  },
  {
    version: "2.14.0",
    items: [
      { tag: "new", label: "In-app browser — open it from the globe in the chat header: tabs, bookmarks, history, downloads, find in page, a right-click menu, ad and tracker blocking, and a choice of search engine" },
      { tag: "new", label: "Ask Marven about the page you're reading — the browser hands it the page's text or your selection" },
      { tag: "new", label: "Arabic interface — switch the app language in Settings, with right-to-left layout throughout" },
      { tag: "new", label: "Command palette in chat and agent mode — jump to any Settings page, open a bookmark, or see keyboard shortcuts" },
      { tag: "new", label: "Edited and retried messages keep every version, and you can retry with a different model" },
      { tag: "new", label: "Memory page in Settings — edit or delete what Marven remembers, with Undo when something new is saved" },
      { tag: "new", label: "Report a problem from Settings, with app info and recent logs attached" },
      { tag: "new", label: "Agent mode works with LM Studio and llama-server; local vision models receive images" },
      { tag: "imp", label: "Redesigned agent workspace: the conversation comes first, with files, changes and the terminal in a slide-in panel" },
      { tag: "imp", label: "Reworked model picker, resizable sidebar and browser panel, a new logo, and a chat list with a ⋯ menu for Rename, Pin and Delete" },
      { tag: "imp", label: "The agent knows today's date, time and time zone" },
      { tag: "fix", label: "Ollama chats now have memory, the system prompt and streaming; replies can be stopped and one slow reply no longer blocks the others" },
      { tag: "fix", label: "Provider errors are shown as they are instead of \"couldn't reach the server\"" },
      { tag: "fix", label: "Saved API keys are no longer wiped when secure storage is unavailable" },
      { tag: "fix", label: "Quit works properly on macOS, only one copy of Marven runs, and deleted conversations stay deleted after a quick quit" },
      { tag: "fix", label: "The agent can't write outside the workspace through symlinks, and stopping a script stops its whole process tree" },
    ],
  },
  {
    version: "2.13.0",
    items: [
      { tag: "new", label: "Project rules file — drop a MARVEN.md (or .marven/rules.md) in your workspace and its conventions are injected into every agent run" },
      { tag: "new", label: "Conversations now persist to a local SQLite database, removing the localStorage size limit — image attachments and long histories survive restarts reliably" },
      { tag: "new", label: "Model failover — configure a fallback chain (e.g. Groq → OpenAI) and the agent automatically continues on rate limits or outages instead of failing mid-task" },
      { tag: "fix", label: "Switching agent conversations mid-run no longer streams the old reply into the wrong thread" },
      { tag: "fix", label: "A transient rate limit during auto-summarize no longer permanently truncates a conversation's memory" },
      { tag: "fix", label: "Agent approval gates and workspace containment are enforced from persisted settings server-side — crafted requests can no longer skip confirmations or read outside approved folders" },
      { tag: "fix", label: "Terminal sessions now survive collapsing the panel or switching workspaces — running dev servers keep going, and output is replayed when you return" },
      { tag: "fix", label: "Parallel tool calls from Claude/OpenAI-style models all execute; malformed tool-call arguments are reported back to the model instead of silently misfiring" },
      { tag: "fix", label: "Language-server and MCP child-process failures no longer take down the whole app" },
      { tag: "fix", label: "Checkpoint undo history is scoped per workspace and reverts keep working across agent conversations" },
      { tag: "imp", label: "File explorer preserves your collapsed folders during agent runs; chat auto-scroll no longer fights you while reading; wake-word keeps the last syllable of each command" },
      { tag: "imp", label: "Codebase indexing now reports failures (Ollama down, model mismatch) instead of quietly finishing with zero files indexed" },
    ],
  },
  {
    version: "2.12.4",
    items: [
      { tag: "fix", label: "Unsigned desktop builds no longer export empty certificate variables, allowing electron-builder to skip signing cleanly" },
    ],
  },
  {
    version: "2.12.3",
    items: [
      { tag: "fix", label: "Unsigned-release mode now lets macOS and Windows packaging proceed temporarily when signing certificates are unavailable" },
      { tag: "imp", label: "Automatic downloads and install-on-quit remain enabled; release logs clearly warn when artifacts are unsigned" },
    ],
  },
  {
    version: "2.12.2",
    items: [
      { tag: "fix", label: "Release verification now receives the same macOS and Windows signing configuration as the packaging step" },
    ],
  },
  {
    version: "2.12.1",
    items: [
      { tag: "fix", label: "Windows agent write approvals now normalize workspace paths correctly, restoring previews and rejection handling" },
      { tag: "fix", label: "CI uses Node 22 and Node 24-compatible GitHub Actions runtimes, removing the Node 20 deprecation warnings" },
    ],
  },
  {
    version: "2.12.0",
    items: [
      { tag: "fix", label: "External websites and local text-to-speech now launch through argument-safe processes, closing shell-injection paths" },
      { tag: "fix", label: "Conversation memory IDs, agent checkpoints, and checkpoint revert actions are restricted to their intended directories" },
      { tag: "fix", label: "Large existing files remain behind the write-approval gate, and read-only agents can no longer save memory" },
      { tag: "fix", label: "Production startup authenticates its local health check with a per-launch token before opening the app window" },
      { tag: "new", label: "Workspace safety profiles, encrypted settings, safer indexing, diagnostics, and release verification are now covered by focused regression checks" },
    ],
  },
  {
    version: "2.11.0",
    items: [
      { tag: "fix", label: "Security hardening pass — closed a command-injection path in open-in-browser, agent shell commands (run_command) now require your approval, added a content-security-policy and renderer sandbox, SSRF protections on the fetch_url tool, and workspace symlink-escape guards" },
      { tag: "fix", label: "Conversations are no longer silently lost when local storage fills up — image/document attachments are dropped first so your chat text is preserved, and deleting your last conversation now sticks across restarts" },
      { tag: "imp", label: "Provider API keys are kept out of the terminal and language-server processes; file writes no longer mangle content that legitimately contains backslash-n / backslash-t sequences" },
    ],
  },
  {
    version: "2.10.0",
    items: [
      { tag: "new", label: "Workflow Intelligence panel — one-click project scan (stack & entrypoints), change review with severity-ranked findings on your git diff, and a pre-release checklist; run any generated prompt straight through the agent" },
      { tag: "imp", label: "Groq agent now defaults to Llama 3.3 70B instead of 8B — far more reliable multi-step tool calling and instruction following (8B remains selectable for cheap/fast chat)" },
    ],
  },
  {
    version: "2.9.1",
    items: [
      { tag: "new", label: "Edit and resend past user messages in the agent panel (hover the bubble, then Save & resend)" },
      { tag: "fix", label: "Groq chat only sends image parts on Llama 4 Scout/Maverick; text-only Groq models get a clear note instead of API 400 errors" },
      { tag: "fix", label: "Agent with images on Groq vision models upgrades out of Lite tier, adds an image system cue, and keeps per-turn attachments in streamed history" },
    ],
  },
  {
    version: "2.9.0",
    items: [
      { tag: "new", label: "Agent session persistence — thread messages, open editor tabs, and file buffers restore when you return to a conversation" },
      { tag: "new", label: "Workspace disk watcher with a conflict modal when files change on disk while you have unsaved editor edits" },
      { tag: "new", label: "Problems tab in the agent workspace lists LSP diagnostics from open files" },
      { tag: "imp", label: "Editor remembers scroll position per tab; command palette and LSP rename wiring improvements" },
      { tag: "fix", label: "Safer open-in-browser and file:// handling for previews and external links (including Windows paths)" },
      { tag: "fix", label: "Removed the assistant \"Edit prompt\" control so AI replies are not paired with a misleading edit action" },
    ],
  },
  {
    version: "2.8.0",
    items: [
      { tag: "new", label: "Agent auto-verify runs lint, test, or build commands after file edits" },
      { tag: "new", label: "Scoped memory separates global, project, and conversation context" },
      { tag: "new", label: "Git assistant can generate commit messages, commit groups, PR summaries, and change explanations from the current diff" },
      { tag: "fix", label: "Workspace file routes now enforce root boundaries consistently across previews, raw files, serve, search, and replace" },
      { tag: "imp", label: "Git panel was redesigned into a cleaner status → inspect → commit workflow" },
    ],
  },
  {
    version: "2.7.0",
    items: [
      { tag: "new", label: "Adaptive Agent Lite Mode for small / weak models (≤13B) — auto-classifier, 4-tool simple tier, shorter system prompt, retry-on-stall, context pruning" },
      { tag: "new", label: "First-run onboarding wizard — detects Ollama / LM Studio / llama-server and recommends a starter model" },
      { tag: "new", label: "Embedding model auto-pull — nomic-embed-text downloads automatically on first indexing run, with a progress event" },
      { tag: "new", label: "Lite-mode indicator pill in the agent input status line" },
      { tag: "imp", label: "Six new weak-model guards: workspace-tree in lite prompt, phantom-directory refusal, read-before-write enforcement, single-write rule, size-shrink protection, stay-on-task rule" },
      { tag: "imp", label: "All pictographic emojis replaced with custom inline SVG icons" },
      { tag: "imp", label: "Shorter, single-line agent input placeholder" },
      { tag: "imp", label: "Cross-platform CI now runs tests on macOS, Windows, and Linux for every push" },
      { tag: "fix", label: "Codebase indexing TypeError ({}.resolve is not a function) — sqlite-vec and better-sqlite3 are now externalized from the Next bundle" },
      { tag: "fix", label: "better-sqlite3 upgraded to 12.x for compatibility with the Node 22+ V8 ABI used by current Electron" },
      { tag: "fix", label: "Clearer error when npm is not on PATH during LSP install" },
    ],
  },
  {
    version: "2.6.1",
    items: [
      { tag: "fix", label: "AI Backends toggles now reflect in model selector immediately" },
      { tag: "fix", label: "Model selector stays the same size across all tabs and states" },
    ],
  },
  {
    version: "2.6.0",
    items: [
      { tag: "new", label: "LM Studio local backend support" },
      { tag: "new", label: "llama-server (llama.cpp) local backend support" },
      { tag: "new", label: "Cloud/Local model selector with provider tabs" },
      { tag: "new", label: "AI Backends settings panel with provider toggles" },
      { tag: "imp", label: "Provider and model persist across sessions" },
    ],
  },
  {
    version: "2.5.3",
    items: [
      { tag: "new", label: "What's New card on first launch after update" },
      { tag: "new", label: "Midnight & Aurora themes" },
      { tag: "fix", label: "Voice no longer double-fires" },
      { tag: "fix", label: "STT audio fix for Groq" },
      { tag: "imp", label: "Windows keyboard shortcuts corrected" },
    ],
  },
];

export function getRelease(version: string): Release | undefined {
  return CHANGELOG.find((r) => r.version === version);
}
