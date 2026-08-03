import sample from "../public/sample-word-bank.json";
import { buildReadingPrompt, parseArticleResult, splitHighlightedText, stripCodeFence } from "./ai";

describe("listening article flow", () => {
  it("builds a prompt containing every target word", () => {
    const prompt = buildReadingPrompt(sample.words.slice(0, 2));
    expect(prompt).toContain("anchor");
    expect(prompt).toContain("brisk");
    expect(prompt).toContain("150-250");
  });

  it("removes markdown fences and validates all target words", () => {
    const payload = { title: "Test", body: "A brisk anchor keeps the boat safe.", targetWords: ["brisk", "anchor"], translations: [], questions: [] };
    const value = `\`\`\`json\n${JSON.stringify(payload)}\n\`\`\``;
    expect(stripCodeFence(value)).toBe(JSON.stringify(payload));
    expect(parseArticleResult(value, ["brisk", "anchor"]).title).toBe("Test");
    expect(() => parseArticleResult(value, ["missing"])).toThrow("targetWords");
    const missingBody = JSON.stringify({ ...payload, body: "No target here.", targetWords: ["missing"] });
    expect(() => parseArticleResult(missingBody, ["missing"])).toThrow("缺少目标词");
  });

  it("highlights only target words", () => {
    const parts = splitHighlightedText("Anchor and anchorages are different.", ["anchor"]);
    expect(parts.filter((part) => part.target)).toHaveLength(1);
  });
});
