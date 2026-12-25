import { describe, expect, it } from "vitest";
import { loadTokenizer, shellTokens } from "./highlightCode";

const text = (tokens: { text: string }[]) => tokens.map((t) => t.text).join("");
const cls = (tokens: { text: string; cls: string }[], part: string) => tokens.find((t) => t.text === part)?.cls;

describe("code colours", () => {
  it.each(["ts", "tsx", "js", "python", "html", "css", "json", "yaml", "rust", "java", "c++", "php", "sql", "xml", "bash"])(
    "%s keeps the code exactly as written",
    async (language) => {
      const code = 'const a = "x"; // note\n\n  if (a) { return 1 }\n<b c="d">\n';
      const tokenize = await loadTokenizer(language);
      expect(text(tokenize!(code))).toBe(code);
    },
  );

  it("colours keywords, strings and comments", async () => {
    const tokens = (await loadTokenizer("TypeScript"))!('const a = "x"; // note');
    expect(cls(tokens, "const")).toContain("tok-keyword");
    expect(cls(tokens, '"x"')).toContain("tok-string");
    expect(cls(tokens, "// note")).toContain("tok-comment");
  });

  it("reads shell commands", () => {
    const tokens = shellTokens('git log --oneline "$X" # recent\necho $HOME a#b');
    expect(cls(tokens, "--oneline")).toBe("tok-keyword");
    expect(cls(tokens, "# recent")).toBe("tok-comment");
    expect(cls(tokens, "$HOME")).toBe("tok-propertyName");
    expect(tokens.some((t) => t.cls === "tok-comment" && t.text.includes("b"))).toBe(false);
  });

  it("leaves unknown languages plain", async () => {
    expect(await loadTokenizer("brainfuck")).toBeNull();
    expect(await loadTokenizer("constructor")).toBeNull();
  });
});
