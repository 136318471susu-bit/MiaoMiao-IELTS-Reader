import { findVoice, speak } from "./speech";

describe("voice matching", () => {
  const voice = (lang: string) => ({ lang } as SpeechSynthesisVoice);
  it("prefers the requested accent and falls back to English", () => {
    const voices = [voice("en-US"), voice("en-GB")];
    expect(findVoice(voices, "uk")?.lang).toBe("en-GB");
    expect(findVoice([voice("en-AU")], "us")?.lang).toBe("en-AU");
    expect(findVoice([voice("zh-CN")], "uk")).toBeUndefined();
  });

  it("uses the browser default English voice and reports when playback ends", () => {
    class MockUtterance {
      voice: SpeechSynthesisVoice | null = null;
      lang = "";
      rate = 1;
      onend: (() => void) | null = null;
      constructor(public text: string) {}
    }
    const onEnd = vi.fn();
    const synth = {
      getVoices: () => [],
      cancel: vi.fn(),
      speak: vi.fn((utterance: MockUtterance) => utterance.onend?.()),
    };
    vi.stubGlobal("SpeechSynthesisUtterance", MockUtterance);
    vi.stubGlobal("speechSynthesis", synth);

    expect(speak("anchor", "uk", 0.88, onEnd)).toBeUndefined();
    expect(synth.speak).toHaveBeenCalledOnce();
    expect(onEnd).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });
});
