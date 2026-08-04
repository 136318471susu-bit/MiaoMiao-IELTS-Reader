import {
  BACKUP_SCHEMA,
  type AppSettings,
  type FullBackup,
  type LearningRecord,
  type ProgressBackup,
  type ReadingArticle,
  type WordBank,
  type WordEntry,
} from "./types";

const DB_NAME = "miaomiao-ielts-reader";
const DB_VERSION = 1;
const DEFAULT_SETTINGS: AppSettings = {
  pageSize: 12,
  screeningPage: 0,
  sort: "displayOrder",
  overviewIndex: 0,
  overviewFlaggedIndex: 0,
  overviewAutoPlay: true,
  overviewContinuousPlay: false,
  overviewPauseMs: 1500,
  overviewAccent: "uk",
};

let connection: Promise<IDBDatabase> | undefined;

function openDb(): Promise<IDBDatabase> {
  if (connection) return connection;
  connection = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
      if (!db.objectStoreNames.contains("words")) {
        const words = db.createObjectStore("words", { keyPath: "id" });
        words.createIndex("displayOrder", "displayOrder", { unique: false });
        words.createIndex("headword", "headword", { unique: false });
      }
      if (!db.objectStoreNames.contains("progress")) db.createObjectStore("progress", { keyPath: "wordId" });
      if (!db.objectStoreNames.contains("articles")) db.createObjectStore("articles", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("无法打开本地数据库"));
  });
  return connection;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("本地数据库操作失败"));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("本地数据事务已取消"));
    transaction.onerror = () => reject(transaction.error ?? new Error("本地数据事务失败"));
  });
}

export async function getWordBank(): Promise<WordBank | undefined> {
  const db = await openDb();
  const meta = await requestResult(db.transaction("meta").objectStore("meta").get("wordBank"));
  if (!meta) return undefined;
  const words = await getWords();
  return { ...(meta as Omit<WordBank, "words">), words };
}

export async function getWords(): Promise<WordEntry[]> {
  const db = await openDb();
  const words = await requestResult(db.transaction("words").objectStore("words").getAll()) as WordEntry[];
  return words.sort((a, b) => a.displayOrder - b.displayOrder);
}

export async function saveWordBank(bank: WordBank): Promise<void> {
  const db = await openDb();
  const transaction = db.transaction(["meta", "words"], "readwrite");
  const words = transaction.objectStore("words");
  words.clear();
  for (const word of bank.words) words.put(word);
  const { words: _words, ...meta } = bank;
  transaction.objectStore("meta").put(meta, "wordBank");
  await transactionDone(transaction);
}

export async function getProgress(): Promise<LearningRecord[]> {
  const db = await openDb();
  return requestResult(db.transaction("progress").objectStore("progress").getAll()) as Promise<LearningRecord[]>;
}

export async function saveRecords(records: LearningRecord[]): Promise<void> {
  const db = await openDb();
  const transaction = db.transaction("progress", "readwrite");
  const store = transaction.objectStore("progress");
  for (const record of records) store.put(record);
  await transactionDone(transaction);
}

export async function deleteRecord(wordId: string): Promise<void> {
  const db = await openDb();
  const transaction = db.transaction("progress", "readwrite");
  transaction.objectStore("progress").delete(wordId);
  await transactionDone(transaction);
}

export async function getArticles(): Promise<ReadingArticle[]> {
  const db = await openDb();
  const articles = await requestResult(db.transaction("articles").objectStore("articles").getAll()) as ReadingArticle[];
  return articles.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function saveArticle(article: ReadingArticle): Promise<void> {
  const db = await openDb();
  const transaction = db.transaction("articles", "readwrite");
  transaction.objectStore("articles").put(article);
  await transactionDone(transaction);
}

export async function deleteArticle(id: string): Promise<void> {
  const db = await openDb();
  const transaction = db.transaction("articles", "readwrite");
  transaction.objectStore("articles").delete(id);
  await transactionDone(transaction);
}

export async function getSettings(): Promise<AppSettings> {
  const db = await openDb();
  const value = await requestResult(db.transaction("meta").objectStore("meta").get("settings"));
  return { ...DEFAULT_SETTINGS, ...(value as Partial<AppSettings> | undefined) };
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  const db = await openDb();
  const transaction = db.transaction("meta", "readwrite");
  transaction.objectStore("meta").put(settings, "settings");
  await transactionDone(transaction);
}

export async function makeFullBackup(): Promise<FullBackup> {
  const [wordBank, progress, articles, settings] = await Promise.all([
    getWordBank(), getProgress(), getArticles(), getSettings(),
  ]);
  if (!wordBank) throw new Error("当前没有可备份的词库");
  return { schemaVersion: BACKUP_SCHEMA, exportedAt: new Date().toISOString(), kind: "full", wordBank, progress, articles, settings };
}

export async function makeProgressBackup(): Promise<ProgressBackup> {
  const [progress, settings] = await Promise.all([getProgress(), getSettings()]);
  return { schemaVersion: BACKUP_SCHEMA, exportedAt: new Date().toISOString(), kind: "progress", progress, settings };
}

export async function restoreBackup(backup: FullBackup | ProgressBackup): Promise<void> {
  const db = await openDb();
  const stores = backup.kind === "full" ? ["meta", "words", "progress", "articles"] : ["meta", "progress"];
  const transaction = db.transaction(stores, "readwrite");
  const progress = transaction.objectStore("progress");
  progress.clear();
  for (const record of backup.progress) progress.put(record);
  transaction.objectStore("meta").put(backup.settings, "settings");
  if (backup.kind === "full") {
    const words = transaction.objectStore("words");
    words.clear();
    for (const word of backup.wordBank.words) words.put(word);
    const { words: _words, ...meta } = backup.wordBank;
    transaction.objectStore("meta").put(meta, "wordBank");
    const articles = transaction.objectStore("articles");
    articles.clear();
    for (const article of backup.articles) articles.put(article);
  }
  await transactionDone(transaction);
}

export async function resetAllData(): Promise<void> {
  const db = await openDb();
  const transaction = db.transaction(["meta", "words", "progress", "articles"], "readwrite");
  for (const name of ["meta", "words", "progress", "articles"]) transaction.objectStore(name).clear();
  await transactionDone(transaction);
}

export function downloadJson(filename: string, value: unknown): void {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: "application/json;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
