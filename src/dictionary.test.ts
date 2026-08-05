import { lookupWord } from "./dictionary";

const googleCue = [
  [["提示", "cue"], [null, null, "Tíshì", "kyo͞o"]],
  [
    ["noun", ["球杆", "暗示"]],
    ["verb", ["隐射"]],
  ],
];

function response(value: unknown, ok = true): Response {
  return { ok, status: ok ? 200 : 404, json: async () => value } as Response;
}

describe("online dictionary lookup", () => {
  afterEach(() => vi.restoreAllMocks());

  it("combines Chinese meanings, parts of speech and Wiktionary IPA", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("translate.googleapis.com")) return response(googleCue);
      return response({ parse: { text: '<div class="mw-heading mw-heading2"><h2 id="English">English</h2></div><p><span class="IPA">/kjuː/</span></p>' } });
    });
    await expect(lookupWord("Cue")).resolves.toEqual({
      headword: "cue",
      meanings: ["提示", "球杆", "暗示", "隐射"],
      partOfSpeech: "n. / v.",
      phonetic: "kjuː",
    });
  });

  it("uses the translation pronunciation when Wiktionary has no IPA", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).includes("translate.googleapis.com")) return response(googleCue);
      return response({ error: { code: "missingtitle" } }, false);
    });
    expect((await lookupWord("cue")).phonetic).toBe("kyo͞o");
  });

  it("rejects a lookup that has no Chinese result", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).includes("translate.googleapis.com")) return response([[['madeup', 'madeup']]]);
      return response({ parse: { text: "" } });
    });
    await expect(lookupWord("madeup")).rejects.toThrow("没有查到中文释义");
  });
});
