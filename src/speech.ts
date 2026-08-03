export type Accent = "uk" | "us";

export function findVoice(voices: SpeechSynthesisVoice[], accent: Accent): SpeechSynthesisVoice | undefined {
  const preferred = accent === "uk" ? ["en-GB", "en_GB"] : ["en-US", "en_US"];
  return voices.find((voice) => preferred.some((lang) => voice.lang.toLowerCase() === lang.toLowerCase()))
    ?? voices.find((voice) => voice.lang.toLowerCase().startsWith("en"));
}

export function speak(text: string, accent: Accent, rate = 1): string | undefined {
  if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) return "当前浏览器不支持系统发音";
  const voice = findVoice(window.speechSynthesis.getVoices(), accent);
  if (!voice) return `没有找到${accent === "uk" ? "英音" : "美音"}或其他英语语音，请在系统中安装英语语音包`;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.voice = voice;
  utterance.lang = voice.lang;
  utterance.rate = rate;
  window.speechSynthesis.speak(utterance);
  return undefined;
}
