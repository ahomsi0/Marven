// The looks that are shared: Settings and the first-time setup, and the buttons,
// fields and menus of the whole app.

/** The groups of one page. */
export const pageClass = "space-y-9";
export const groupTitle = "text-title font-semibold text-[var(--m-text)]";
/** Rows with a hairline between them. */
export const rowsClass =
  "divide-y divide-[var(--m-border-subtle)] [&>*]:py-3.5 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0";
export const rowTitle = "text-row text-[var(--m-text)]";
/** What a group or row does, under its title. */
export const hintClass = "mt-0.5 text-ui text-[var(--m-text-muted)]";

export const labelClass = "mb-1.5 block text-ui text-[var(--m-text)]";
export const fieldHint = "mt-1.5 text-caption text-[var(--m-text-muted)]";
/** A text field without a width. */
export const fieldClass =
  "rounded-md border border-[var(--m-border)] bg-[var(--m-bg)] px-3 py-1.5 text-ui text-[var(--m-text)] outline-none transition-colors placeholder:text-[var(--m-text-faint)] hover:border-[var(--m-text-faint)] focus:border-[var(--m-accent)] disabled:cursor-not-allowed disabled:opacity-50";
export const inputClass = `w-full ${fieldClass}`;
export const textareaClass = `block resize-y leading-5 ${inputClass}`;

const button =
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md px-3 py-[7px] text-ui font-medium transition active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40";
/** The one main action of a group. */
export const mainButton = `${button} bg-[var(--m-accent)] text-[var(--m-bg)] hover:opacity-90`;
export const quietButton = `${button} bg-[var(--m-surface-2)] text-[var(--m-text)] hover:bg-[var(--m-surface-3)]`;
/** The second button on something raised: a message box, a menu. */
export const raisedButton = `${button} bg-[var(--m-surface-3)] text-[var(--m-text)] hover:bg-[var(--m-border)]`;
/** The second button in the bar at the top of a panel. */
export const smallButton =
  "inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-md bg-[var(--m-surface-2)] px-2.5 text-ui font-medium text-[var(--m-text)] transition enabled:hover:bg-[var(--m-surface-3)] enabled:active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40";
/** Cancel, and other ways out. */
export const plainButton = `${button} text-[var(--m-text-muted)] hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]`;
export const dangerButton = `${button} bg-[var(--m-danger)]/10 text-[var(--m-danger)] hover:bg-[var(--m-danger)]/20`;

/** A menu, its rows and the line between them. */
export const menuClass = "pop-in rounded-xl border border-[var(--m-border-subtle)] bg-[var(--m-surface-2)] p-1 shadow-2xl";
const menuRow =
  "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-start text-ui transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-40";
export const menuItem = `${menuRow} text-[var(--m-text)] hover:bg-[var(--m-surface-3)] focus-visible:bg-[var(--m-surface-3)]`;
/** Delete, and the like. */
export const menuDangerItem = `${menuRow} text-[var(--m-danger)] hover:bg-[var(--m-danger)]/10`;
export const menuIcon = "text-[var(--m-text-muted)]";
export const menuLine = "mx-2.5 my-1 h-px bg-[var(--m-border-subtle)]";

/** A box that says something to know before going on. */
export const noteClass = "rounded-lg bg-[var(--m-surface-2)] px-3.5 py-3 text-ui text-[var(--m-text-muted)]";
/** The form that opens to add or edit something in a list. */
export const formClass = "space-y-2.5 rounded-xl border border-[var(--m-border-subtle)] bg-[var(--m-surface)] p-4";
/** A card to pick, one of a few side by side. */
export const choiceClass = (active: boolean) =>
  `rounded-lg border text-start transition-colors ${
    active
      ? "border-[var(--m-accent)] bg-[var(--m-accent-soft)]"
      : "border-[var(--m-border-subtle)] hover:border-[var(--m-border)] hover:bg-[var(--m-surface-2)]"
  }`;
/** A row that is pressed as a whole; its text stays in line with the page. */
export const pressRow =
  "-mx-2.5 flex w-[calc(100%+1.25rem)] items-center gap-3 rounded-md px-2.5 py-2 text-start transition-colors hover:bg-[var(--m-surface-2)] active:bg-[var(--m-surface-3)]";
