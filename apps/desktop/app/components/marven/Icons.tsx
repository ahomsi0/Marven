/**
 * Marven's icons: one family (Phosphor, paths in iconPaths.ts) in the text colour.
 *
 * Use `<Icon name="..." />`. Sizes: 16px in buttons, rows and menus (the
 * default), 14px beside 12-13px text, 20px where the icon leads. Set another
 * size with an h-/w- class. Icons are decoration, hidden from screen readers:
 * the button around one carries the name (see IconButton.tsx).
 */
import type { SVGProps } from "react";
import { ICON_PATHS, type IconName } from "./iconPaths";

export type { IconName };

type IconProps = Omit<SVGProps<SVGSVGElement>, "name"> & { className?: string };

export function Icon({ name, className = "", ...rest }: IconProps & { name: IconName }) {
  return (
    // Width and height are attributes, so any h-/w- class wins over them.
    <svg viewBox="0 0 256 256" width={16} height={16} fill="currentColor" aria-hidden className={`shrink-0 ${className}`} {...rest}>
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}

const icon = (name: IconName) => {
  const Named = (p: IconProps) => <Icon name={name} {...p} />;
  Named.displayName = `Icon(${name})`;
  return Named;
};

export const FileIcon = icon("file");
export const DownloadIcon = icon("download-simple");
export const FolderIcon = icon("folder");
export const SearchIcon = icon("magnifying-glass");
export const GlobeIcon = icon("globe");
export const CloudIcon = icon("cloud");
export const HexagonIcon = icon("hexagon");
/** The "Report a glitch" button. */
export const GlitchIcon = icon("bug");
/** The show/hide sidebar toggle. */
export const SidebarIcon = icon("sidebar-simple");
/** The "Chats" view in the sidebar switcher. */
export const ChatBubbleIcon = icon("chat-circle");
/** Agent (coding) sessions. */
export const CodeIcon = icon("code");
export const GearIcon = icon("gear-six");
/** Your profile. */
export const UserIcon = icon("user");
export const HelpCircleIcon = icon("question");
export const InfoIcon = icon("info");
/** "More options" buttons. */
export const DotsIcon = icon("dots-three");
export const PencilIcon = icon("pencil-simple");
export const PinIcon = icon("push-pin");
export const TrashIcon = icon("trash");
export const ChevronRightIcon = icon("caret-right");
export const ChevronDownIcon = icon("caret-down");
export const CheckIcon = icon("check");
export const CloseIcon = icon("x");
/** "What's new" markers and the Anthropic provider badge. */
export const SparkleIcon = icon("sparkle-fill");
/** The Groq provider badge. */
export const BoltIcon = icon("lightning-fill");
/** Local models (e.g. Ollama). */
export const CubeIcon = icon("cube");
