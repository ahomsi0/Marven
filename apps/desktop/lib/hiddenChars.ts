// Characters nobody can see: control, text-direction and zero-width marks. They
// can make a command look like another, so they're written out, or not trusted.

const HIDDEN = "\\u007f-\\u009f\\u00ad\\u061c\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u2069\\ufeff";

/** `text` with them written out (line breaks and tabs stay). */
export const showHidden = (text: string): string =>
  text.replace(new RegExp(`[\\u0000-\\u0008\\u000b-\\u001f${HIDDEN}]`, "g"), (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

/** Whether it has any, a line break or a tab included. */
export const hasHidden = (text: string): boolean => new RegExp(`[\\u0000-\\u001f${HIDDEN}]`).test(text);
