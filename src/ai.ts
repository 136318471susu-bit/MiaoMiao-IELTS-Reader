import type { ReadingArticle, ReadingQuestion, WordEntry } from "./types";

export function buildReadingPrompt(words: WordEntry[]): string {
  const list = words.map((word) => `- ${word.headword}：${word.meanings.join("；")}`).join("\n");
  return `你是一名雅思英语教师。请基于下列目标词生成一篇 150-250 词的英语短文，主题应为雅思常见主题，难度适合雅思 6.5 左右的学习者，并自然使用全部目标词。不要遗漏目标词，不要编造目标词的中文含义。\n\n目标词：\n${list}\n\n请只返回一个 JSON 对象，不要附加解释。结构必须是：\n{\n  "title": "英文标题",\n  "body": "完整英文短文",\n  "targetWords": ${JSON.stringify(words.map((word) => word.headword))},\n  "translations": [{"english":"英文句子","chinese":"逐句中文翻译"}],\n  "questions": [{"id":"q1","type":"meaning","prompt":"题目","options":["选项1","选项2","选项3"],"answer":"正确答案","targetWord":"目标词"}]\n}\n\n请提供 3-5 道词义或填空题。translations 必须覆盖正文各句。`;
}

export function stripCodeFence(value: string): string {
  return value.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
}

export function parseArticleResult(value: string, targetWords: string[], simpleMode = false): ReadingArticle {
  const now = new Date().toISOString();
  if (simpleMode) {
    const body = value.trim();
    if (!body) throw new Error("请先粘贴英文短文");
    const missing = targetWords.filter((word) => !new RegExp(`\\b${escapeRegExp(word)}\\b`, "i").test(body));
    if (missing.length) throw new Error(`短文缺少目标词：${missing.join("、")}`);
    return { id: crypto.randomUUID(), createdAt: now, title: "我的听读短文", body, targetWords, translations: [], questions: [] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripCodeFence(value));
  } catch {
    throw new Error("无法解析 JSON，请确认复制了完整结果，或改用“只粘贴英文短文”模式");
  }
  if (!parsed || typeof parsed !== "object") throw new Error("AI 结果不是有效对象");
  const item = parsed as Record<string, unknown>;
  if (typeof item.title !== "string" || typeof item.body !== "string") throw new Error("结果缺少 title 或 body");
  const returnedTargets = Array.isArray(item.targetWords) ? item.targetWords : [];
  if (!targetWords.every((word) => returnedTargets.some((target) => typeof target === "string" && target.toLowerCase() === word.toLowerCase()))) {
    throw new Error("结果中的 targetWords 不完整");
  }
  const missing = targetWords.filter((word) => !new RegExp(`\\b${escapeRegExp(word)}\\b`, "i").test(item.body as string));
  if (missing.length) throw new Error(`短文缺少目标词：${missing.join("、")}`);
  const translations = Array.isArray(item.translations)
    ? item.translations.filter((row): row is { english: string; chinese: string } => Boolean(row && typeof row.english === "string" && typeof row.chinese === "string"))
    : [];
  const questions = Array.isArray(item.questions)
    ? item.questions.filter((row): row is ReadingQuestion => Boolean(row && typeof row.id === "string" && typeof row.prompt === "string" && typeof row.answer === "string"))
    : [];
  return {
    id: crypto.randomUUID(),
    createdAt: now,
    title: item.title,
    body: item.body,
    targetWords,
    translations,
    questions,
  };
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function splitHighlightedText(text: string, targets: string[]): Array<{ text: string; target?: string }> {
  if (!targets.length) return [{ text }];
  const sorted = [...targets].sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`\\b(${sorted.map(escapeRegExp).join("|")})\\b`, "gi");
  return text.split(pattern).filter(Boolean).map((part) => {
    const target = targets.find((word) => word.toLowerCase() === part.toLowerCase());
    return { text: part, target };
  });
}
