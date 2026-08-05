export interface DictionaryLookupResult {
  headword: string;
  meanings: string[];
  partOfSpeech: string;
  phonetic: string;
}

const PART_OF_SPEECH: Record<string, string> = {
  noun: "n.",
  verb: "v.",
  adjective: "adj.",
  adverb: "adv.",
  pronoun: "pron.",
  preposition: "prep.",
  conjunction: "conj.",
  interjection: "interj.",
  determiner: "det.",
};

function unique(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

async function fetchJson(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 9000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`查询服务返回 ${response.status}`);
    return response.json() as Promise<unknown>;
  } finally {
    window.clearTimeout(timer);
  }
}

function parseTranslation(value: unknown): Omit<DictionaryLookupResult, "headword" | "phonetic"> & { fallbackPhonetic: string } {
  if (!Array.isArray(value)) throw new Error("翻译结果格式无法识别");
  const meanings: string[] = [];
  const parts: string[] = [];
  let fallbackPhonetic = "";
  const translations = value[0];
  if (Array.isArray(translations)) {
    for (const segment of translations) {
      if (!Array.isArray(segment)) continue;
      if (typeof segment[0] === "string") meanings.push(segment[0]);
      if (!fallbackPhonetic && typeof segment[3] === "string") fallbackPhonetic = segment[3];
    }
  }
  const dictionaryEntries = value[1];
  if (Array.isArray(dictionaryEntries)) {
    for (const entry of dictionaryEntries) {
      if (!Array.isArray(entry)) continue;
      if (typeof entry[0] === "string") parts.push(PART_OF_SPEECH[entry[0].toLowerCase()] ?? entry[0]);
      if (Array.isArray(entry[1])) {
        for (const meaning of entry[1]) if (typeof meaning === "string") meanings.push(meaning);
      }
    }
  }
  const chineseMeanings = unique(meanings).filter((meaning) => /[\u3400-\u9fff]/.test(meaning));
  if (!chineseMeanings.length) throw new Error("没有查到中文释义，请检查拼写或手动填写");
  return { meanings: chineseMeanings.slice(0, 8), partOfSpeech: unique(parts).join(" / "), fallbackPhonetic };
}

async function lookupTranslation(headword: string): Promise<ReturnType<typeof parseTranslation>> {
  const query = encodeURIComponent(headword);
  const value = await fetchJson(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&dt=bd&dt=rm&q=${query}`);
  return parseTranslation(value);
}

function cleanPhonetic(value: string): string {
  return value.trim().replace(/^[\/\[]+|[\/\]]+$/g, "").trim();
}

async function lookupWiktionaryPhonetic(headword: string): Promise<string> {
  const page = encodeURIComponent(headword);
  const value = await fetchJson(`https://en.wiktionary.org/w/api.php?action=parse&format=json&origin=*&page=${page}&prop=text&formatversion=2`);
  if (!value || typeof value !== "object") return "";
  const parse = (value as { parse?: { text?: unknown } }).parse;
  if (typeof parse?.text !== "string") return "";
  const document = new DOMParser().parseFromString(parse.text, "text/html");
  const englishHeading = document.querySelector("#English");
  let node = englishHeading?.closest(".mw-heading2")?.nextElementSibling ?? englishHeading?.parentElement?.nextElementSibling ?? null;
  while (node) {
    if (node.matches(".mw-heading2") || node.querySelector(":scope > #English")) break;
    const ipa = node.matches(".IPA") ? node : node.querySelector(".IPA");
    if (ipa?.textContent) return cleanPhonetic(ipa.textContent);
    node = node.nextElementSibling;
  }
  return "";
}

export async function lookupWord(headword: string): Promise<DictionaryLookupResult> {
  const normalized = headword.trim().toLowerCase();
  if (!normalized) throw new Error("请先输入英文单词");
  if (!/^[a-z][a-z' -]*$/i.test(normalized)) throw new Error("英文单词只可包含字母、空格、连字符或撇号");
  const [translation, wiktionary] = await Promise.allSettled([
    lookupTranslation(normalized),
    lookupWiktionaryPhonetic(normalized),
  ]);
  if (translation.status === "rejected") {
    throw new Error(translation.reason instanceof Error ? translation.reason.message : "在线翻译暂时不可用，请稍后重试或手动填写");
  }
  return {
    headword: normalized,
    meanings: translation.value.meanings,
    partOfSpeech: translation.value.partOfSpeech,
    phonetic: wiktionary.status === "fulfilled" && wiktionary.value ? wiktionary.value : translation.value.fallbackPhonetic,
  };
}
