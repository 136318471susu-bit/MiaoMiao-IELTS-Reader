import {
  BACKUP_SCHEMA,
  DRIVE_SYNC_SCHEMA,
  type AppSettings,
  type DriveSyncSnapshot,
  type FullBackup,
  type LearningRecord,
  type ProgressBackup,
  type ReadingArticle,
  type SyncMetadata,
  type WordBank,
  type WordEntry,
} from "./types";

const DB_NAME = "miaomiao-ielts-reader";
const DB_VERSION = 1;
const SYNC_META_KEY = "syncMetadata";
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

function newDeviceId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `device-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function emptySyncMetadata(): SyncMetadata {
  return {
    deviceId: newDeviceId(),
    deletedRecordIds: {},
    deletedArticleIds: {},
    deletedCustomWordIds: {},
  };
}

function normalizeSyncMetadata(value: unknown): SyncMetadata {
  if (!value || typeof value !== "object") return emptySyncMetadata();
  const candidate = value as Partial<SyncMetadata>;
  return {
    deviceId: typeof candidate.deviceId === "string" && candidate.deviceId ? candidate.deviceId : newDeviceId(),
    wordBankUpdatedAt: typeof candidate.wordBankUpdatedAt === "string" ? candidate.wordBankUpdatedAt : undefined,
    settingsUpdatedAt: typeof candidate.settingsUpdatedAt === "string" ? candidate.settingsUpdatedAt : undefined,
    deletedRecordIds: candidate.deletedRecordIds && typeof candidate.deletedRecordIds === "object" ? candidate.deletedRecordIds : {},
    deletedArticleIds: candidate.deletedArticleIds && typeof candidate.deletedArticleIds === "object" ? candidate.deletedArticleIds : {},
    deletedCustomWordIds: candidate.deletedCustomWordIds && typeof candidate.deletedCustomWordIds === "object" ? candidate.deletedCustomWordIds : {},
    lastSyncedAt: typeof candidate.lastSyncedAt === "string" ? candidate.lastSyncedAt : undefined,
  };
}

function stampRecords(records: LearningRecord[], at = new Date().toISOString()): LearningRecord[] {
  return records.map((record) => ({ ...record, updatedAt: at }));
}

function stampArticle(article: ReadingArticle, at = new Date().toISOString()): ReadingArticle {
  return { ...article, updatedAt: at };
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

export async function getSyncMetadata(): Promise<SyncMetadata> {
  const db = await openDb();
  const value = await requestResult(db.transaction("meta").objectStore("meta").get(SYNC_META_KEY));
  return normalizeSyncMetadata(value);
}

async function saveSyncMetadata(metadata: SyncMetadata): Promise<void> {
  const db = await openDb();
  const transaction = db.transaction("meta", "readwrite");
  transaction.objectStore("meta").put(metadata, SYNC_META_KEY);
  await transactionDone(transaction);
}

export async function saveWordBank(bank: WordBank): Promise<void> {
  const now = new Date().toISOString();
  const metadata = await getSyncMetadata();
  metadata.wordBankUpdatedAt = now;
  for (const word of bank.words) if (word.isCustom) delete metadata.deletedCustomWordIds[word.id];
  const db = await openDb();
  const transaction = db.transaction(["meta", "words"], "readwrite");
  const words = transaction.objectStore("words");
  words.clear();
  for (const word of bank.words) words.put(word);
  const { words: _words, ...meta } = bank;
  transaction.objectStore("meta").put(meta, "wordBank");
  transaction.objectStore("meta").put(metadata, SYNC_META_KEY);
  await transactionDone(transaction);
}

export async function getProgress(): Promise<LearningRecord[]> {
  const db = await openDb();
  return requestResult(db.transaction("progress").objectStore("progress").getAll()) as Promise<LearningRecord[]>;
}

export async function saveRecords(records: LearningRecord[]): Promise<void> {
  const at = new Date().toISOString();
  const stamped = stampRecords(records, at);
  const metadata = await getSyncMetadata();
  for (const record of stamped) delete metadata.deletedRecordIds[record.wordId];
  const db = await openDb();
  const transaction = db.transaction(["progress", "meta"], "readwrite");
  const store = transaction.objectStore("progress");
  for (const record of stamped) store.put(record);
  transaction.objectStore("meta").put(metadata, SYNC_META_KEY);
  await transactionDone(transaction);
}

export async function deleteRecord(wordId: string): Promise<void> {
  const metadata = await getSyncMetadata();
  metadata.deletedRecordIds[wordId] = new Date().toISOString();
  const db = await openDb();
  const transaction = db.transaction(["progress", "meta"], "readwrite");
  transaction.objectStore("progress").delete(wordId);
  transaction.objectStore("meta").put(metadata, SYNC_META_KEY);
  await transactionDone(transaction);
}

export async function markCustomWordDeleted(wordId: string): Promise<void> {
  const metadata = await getSyncMetadata();
  metadata.deletedCustomWordIds[wordId] = new Date().toISOString();
  await saveSyncMetadata(metadata);
}

export async function getArticles(): Promise<ReadingArticle[]> {
  const db = await openDb();
  const articles = await requestResult(db.transaction("articles").objectStore("articles").getAll()) as ReadingArticle[];
  return articles.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function saveArticle(article: ReadingArticle): Promise<void> {
  const saved = stampArticle(article);
  const metadata = await getSyncMetadata();
  delete metadata.deletedArticleIds[saved.id];
  const db = await openDb();
  const transaction = db.transaction(["articles", "meta"], "readwrite");
  transaction.objectStore("articles").put(saved);
  transaction.objectStore("meta").put(metadata, SYNC_META_KEY);
  await transactionDone(transaction);
}

export async function deleteArticle(id: string): Promise<void> {
  const metadata = await getSyncMetadata();
  metadata.deletedArticleIds[id] = new Date().toISOString();
  const db = await openDb();
  const transaction = db.transaction(["articles", "meta"], "readwrite");
  transaction.objectStore("articles").delete(id);
  transaction.objectStore("meta").put(metadata, SYNC_META_KEY);
  await transactionDone(transaction);
}

export async function getSettings(): Promise<AppSettings> {
  const db = await openDb();
  const value = await requestResult(db.transaction("meta").objectStore("meta").get("settings"));
  return { ...DEFAULT_SETTINGS, ...(value as Partial<AppSettings> | undefined) };
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  const metadata = await getSyncMetadata();
  metadata.settingsUpdatedAt = new Date().toISOString();
  const db = await openDb();
  const transaction = db.transaction("meta", "readwrite");
  transaction.objectStore("meta").put(settings, "settings");
  transaction.objectStore("meta").put(metadata, SYNC_META_KEY);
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
  const now = new Date().toISOString();
  const currentMetadata = await getSyncMetadata();
  const metadata: SyncMetadata = {
    ...currentMetadata,
    wordBankUpdatedAt: backup.kind === "full" ? now : currentMetadata.wordBankUpdatedAt,
    settingsUpdatedAt: now,
    deletedRecordIds: {},
    deletedArticleIds: backup.kind === "full" ? {} : currentMetadata.deletedArticleIds,
    deletedCustomWordIds: backup.kind === "full" ? {} : currentMetadata.deletedCustomWordIds,
  };
  const progress = stampRecords(backup.progress, now);
  const articles = backup.kind === "full" ? backup.articles.map((article) => stampArticle(article, now)) : [];
  const db = await openDb();
  const stores = backup.kind === "full" ? ["meta", "words", "progress", "articles"] : ["meta", "progress"];
  const transaction = db.transaction(stores, "readwrite");
  const progressStore = transaction.objectStore("progress");
  progressStore.clear();
  for (const record of progress) progressStore.put(record);
  transaction.objectStore("meta").put(backup.settings, "settings");
  if (backup.kind === "full") {
    const words = transaction.objectStore("words");
    words.clear();
    for (const word of backup.wordBank.words) words.put(word);
    const { words: _words, ...meta } = backup.wordBank;
    transaction.objectStore("meta").put(meta, "wordBank");
    const articlesStore = transaction.objectStore("articles");
    articlesStore.clear();
    for (const article of articles) articlesStore.put(article);
  }
  transaction.objectStore("meta").put(metadata, SYNC_META_KEY);
  await transactionDone(transaction);
}

export async function makeDriveSyncSnapshot(): Promise<DriveSyncSnapshot> {
  const [wordBank, progress, articles, settings, savedMetadata] = await Promise.all([
    getWordBank(), getProgress(), getArticles(), getSettings(), getSyncMetadata(),
  ]);
  const now = new Date().toISOString();
  const metadata = { ...savedMetadata };
  let changed = false;
  if (wordBank && !metadata.wordBankUpdatedAt) {
    metadata.wordBankUpdatedAt = now;
    changed = true;
  }
  if (wordBank && !metadata.settingsUpdatedAt) {
    metadata.settingsUpdatedAt = now;
    changed = true;
  }
  const normalizedProgress = progress.map((record) => record.updatedAt ? record : { ...record, updatedAt: now });
  const normalizedArticles = articles.map((article) => article.updatedAt ? article : { ...article, updatedAt: article.createdAt || now });
  if (changed) await saveSyncMetadata(metadata);
  return {
    schemaVersion: DRIVE_SYNC_SCHEMA,
    kind: "drive-sync",
    updatedAt: now,
    wordBank,
    progress: normalizedProgress,
    articles: normalizedArticles,
    settings: metadata.settingsUpdatedAt ? settings : undefined,
    metadata,
  };
}

export async function applyDriveSyncSnapshot(snapshot: DriveSyncSnapshot): Promise<void> {
  const localMetadata = await getSyncMetadata();
  const now = new Date().toISOString();
  const metadata: SyncMetadata = {
    ...snapshot.metadata,
    deviceId: localMetadata.deviceId,
    lastSyncedAt: now,
  };
  const db = await openDb();
  const transaction = db.transaction(["meta", "words", "progress", "articles"], "readwrite");
  const meta = transaction.objectStore("meta");
  const words = transaction.objectStore("words");
  const progress = transaction.objectStore("progress");
  const articles = transaction.objectStore("articles");
  words.clear();
  progress.clear();
  articles.clear();
  if (snapshot.wordBank) {
    for (const word of snapshot.wordBank.words) words.put(word);
    const { words: _words, ...wordBankMeta } = snapshot.wordBank;
    meta.put(wordBankMeta, "wordBank");
  } else {
    meta.delete("wordBank");
  }
  for (const record of snapshot.progress) progress.put(record);
  for (const article of snapshot.articles) articles.put(article);
  if (snapshot.settings) meta.put(snapshot.settings, "settings");
  meta.put(metadata, SYNC_META_KEY);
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
