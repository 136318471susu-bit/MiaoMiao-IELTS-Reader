import sample from "../public/sample-word-bank.json";
import { safePhonetic, validateBackup, validateWordBank } from "./validation";

describe("word-bank validation", () => {
  it("accepts the public sample bank", () => {
    expect(validateWordBank(sample).wordCount).toBe(6);
  });

  it("rejects an invalid bank without mutating the input", () => {
    const invalid = structuredClone(sample) as typeof sample;
    invalid.wordCount = 99;
    expect(() => validateWordBank(invalid)).toThrow("wordCount");
    expect(invalid.words).toHaveLength(6);
  });

  it("rejects unsupported backups", () => {
    expect(() => validateBackup({ schemaVersion: "0", kind: "progress" })).toThrow("版本");
  });

  it("hides unreliable phonetic text", () => {
    expect(safePhonetic("normal")).toBe("normal");
    expect(safePhonetic("bad�text")).toBe("");
  });
});
