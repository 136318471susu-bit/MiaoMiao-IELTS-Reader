export type Accent = "uk" | "us";

export function findVoice(voices: SpeechSynthesisVoice[], accent: Accent): SpeechSynthesisVoice | undefined {
  const preferred = accent === "uk" ? ["en-GB", "en_GB"] : ["en-US", "en_US"];
  return voices.find((voice) => preferred.some((lang) => voice.lang.toLowerCase() === lang.toLowerCase()))
    ?? voices.find((voice) => voice.lang.toLowerCase().startsWith("en"));
}

export function speak(text: string, accent: Accent, rate = 1, onEnd?: () => void): string | undefined {
  if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) return "当前浏览器不支持系统发音";
  const voice = findVoice(window.speechSynthesis.getVoices(), accent);
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  if (voice) utterance.voice = voice;
  utterance.lang = voice?.lang ?? (accent === "uk" ? "en-GB" : "en-US");
  utterance.rate = rate;
  if (onEnd) utterance.onend = onEnd;
  window.speechSynthesis.speak(utterance);
  return undefined;
}
