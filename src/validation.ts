import {
  BACKUP_SCHEMA,
  WORD_BANK_SCHEMA,
  type FullBackup,
  type LearningRecord,
  type ProgressBackup,
  type ReadingArticle,
  type WordBank,
  type WordEntry,
} from "./types";

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

export function isWordEntry(value: unknown): value is WordEntry {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.id === "string" &&
    typeof item.headword === "string" &&
    item.headword.length > 0 &&
    typeof item.originalHeadword === "string" &&
    typeof item.partOfSpeech === "string" &&
    isStringArray(item.meanings) &&
    typeof item.rawPhonetic === "string" &&
    isStringArray(item.derivedWords) &&
    isStringArray(item.synonyms) &&
    isStringArray(item.antonyms) &&
    isStringArray(item.similarWords) &&
    Number.isInteger(item.displayOrder) &&
    typeof item.needsReview === "boolean" &&
    (item.isCustom === undefined || typeof item.isCustom === "boolean") &&
    (item.createdAt === undefined || typeof item.createdAt === "string")
  );
}

export function validateWordBank(value: unknown): WordBank {
  if (!value || typeof value !== "object") throw new Error("文件不是有效的 JSON 对象");
  const bank = value as Record<string, unknown>;
  if (bank.schemaVersion !== WORD_BANK_SCHEMA) {
    throw new Error(`词库版本不支持，需要 ${WORD_BANK_SCHEMA}`);
  }
  if (!Array.isArray(bank.words) || !bank.words.every(isWordEntry)) {
    throw new Error("words 数组或必需字段不完整");
  }
  if (bank.wordCount !== bank.words.length) throw new Error("wordCount 与实际单词数量不一致");
  const ids = new Set(bank.words.map((word) => word.id));
  if (ids.size !== bank.words.length) throw new Error("词库中存在重复 ID");
  return bank as unknown as WordBank;
}

function looksLikeProgress(value: unknown): value is LearningRecord[] {
  return Array.isArray(value) && value.every((item) => item && typeof item === "object" && typeof item.wordId === "string");
}

function looksLikeArticles(value: unknown): value is ReadingArticle[] {
  return Array.isArray(value) && value.every((item) => item && typeof item === "object" && typeof item.id === "string");
}

function looksLikeSettings(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const settings = value as Record<string, unknown>;
  return [10, 12, 15].includes(settings.pageSize as number)
    && Number.isInteger(settings.screeningPage)
    && ["displayOrder", "alphabetical"].includes(settings.sort as string);
}

export function validateBackup(value: unknown): FullBackup | ProgressBackup {
  if (!value || typeof value !== "object") throw new Error("备份不是有效对象");
  const backup = value as Record<string, unknown>;
  if (backup.schemaVersion !== BACKUP_SCHEMA) throw new Error(`备份版本不支持，需要 ${BACKUP_SCHEMA}`);
  if (backup.kind === "full") {
    validateWordBank(backup.wordBank);
    if (!looksLikeProgress(backup.progress) || !looksLikeArticles(backup.articles) || !looksLikeSettings(backup.settings)) throw new Error("完整备份结构不完整");
    return backup as unknown as FullBackup;
  }
  if (backup.kind === "progress" && looksLikeProgress(backup.progress) && looksLikeSettings(backup.settings)) return backup as unknown as ProgressBackup;
  throw new Error("无法识别备份类型或内容不完整");
}

export async function readJsonFile(file: File): Promise<unknown> {
  try {
    return JSON.parse(await file.text());
  } catch {
    throw new Error("JSON 解析失败，请确认文件完整且编码为 UTF-8");
  }
}

export function safePhonetic(value: string): string {
  if (!value || value.length > 80 || /[�\u0000-\u001f]/.test(value)) return "";
  return value;
}
