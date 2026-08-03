import { findVoice } from "./speech";

describe("voice matching", () => {
  const voice = (lang: string) => ({ lang } as SpeechSynthesisVoice);
  it("prefers the requested accent and falls back to English", () => {
    const voices = [voice("en-US"), voice("en-GB")];
    expect(findVoice(voices, "uk")?.lang).toBe("en-GB");
    expect(findVoice([voice("en-AU")], "us")?.lang).toBe("en-AU");
    expect(findVoice([voice("zh-CN")], "uk")).toBeUndefined();
  });
});
