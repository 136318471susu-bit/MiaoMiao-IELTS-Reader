import { DRIVE_SYNC_SCHEMA, type DriveSyncSnapshot, type LearningRecord, type ReadingArticle, type SyncMetadata, type WordBank, type WordEntry } from "./types";
import { applyDriveSyncSnapshot, makeDriveSyncSnapshot } from "./db";

export const GOOGLE_DRIVE_CLIENT_ID = "262068098910-dqhcquto0fckh3o61cget2dutk43amda.apps.googleusercontent.com";
const GOOGLE_DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
const GOOGLE_IDENTITY_SCRIPT = "https://accounts.google.com/gsi/client";
const DRIVE_FILE_NAME = "miaomiao-ielts-reader-sync.json";
const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";

interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GoogleTokenClient {
  requestAccessToken(options?: { prompt?: string }): void;
}

interface GoogleIdentityApi {
  accounts: {
    oauth2: {
      initTokenClient(options: {
        client_id: string;
        scope: string;
        callback: (response: GoogleTokenResponse) => void;
        error_callback?: (error: { type?: string }) => void;
      }): GoogleTokenClient;
    };
  };
}

declare global {
  interface Window {
    google?: GoogleIdentityApi;
  }
}

export interface DriveSyncResult {
  createdCloudFile: boolean;
  mergedCloudChanges: boolean;
  lastSyncedAt: string;
}

let googleScriptPromise: Promise<GoogleIdentityApi> | undefined;

function isoTime(value?: string): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function later(left?: string, right?: string): string | undefined {
  return isoTime(left) >= isoTime(right) ? left : right;
}

function newestRecordTime(record: LearningRecord): string | undefined {
  const historyTime = record.reviewHistory?.reduce<string | undefined>((latest, event) => later(latest, event.at), undefined);
  return [record.updatedAt, record.lastReviewedAt, record.overviewSeenAt, record.nextReviewAt, historyTime]
    .reduce<string | undefined>((latest, value) => later(latest, value), undefined);
}

function newestArticleTime(article: ReadingArticle): string | undefined {
  return later(article.updatedAt, article.createdAt);
}

function newestWordTime(word: WordEntry, bankUpdatedAt?: string): string | undefined {
  return [word.updatedAt, word.createdAt, bankUpdatedAt].reduce<string | undefined>((latest, value) => later(latest, value), undefined);
}

function mergeTombstones(left: Record<string, string>, right: Record<string, string>): Record<string, string> {
  const merged: Record<string, string> = { ...left };
  for (const [id, value] of Object.entries(right)) merged[id] = later(merged[id], value) ?? value;
  return Object.fromEntries(Object.entries(merged).sort((a, b) => isoTime(b[1]) - isoTime(a[1])).slice(0, 5000));
}

function isNewerOrEqual(candidate: string | undefined, baseline: string | undefined): boolean {
  return isoTime(candidate) >= isoTime(baseline);
}

function mergeCollection<T extends { id?: string; wordId?: string }>(
  local: T[],
  cloud: T[],
  getId: (item: T) => string,
  updatedAt: (item: T) => string | undefined,
  deleted: Record<string, string>,
): T[] {
  const values = new Map<string, T>();
  for (const item of [...cloud, ...local]) {
    const id = getId(item);
    const existing = values.get(id);
    if (!existing || isNewerOrEqual(updatedAt(item), updatedAt(existing))) values.set(id, item);
  }
  return [...values.entries()]
    .filter(([id, item]) => isoTime(deleted[id]) < isoTime(updatedAt(item)))
    .map(([, item]) => item);
}

function mergeWordBanks(local: WordBank | undefined, cloud: WordBank | undefined, localMetadata: SyncMetadata, cloudMetadata: SyncMetadata): WordBank | undefined {
  if (!local && !cloud) return undefined;
  const localBase = local?.words.filter((word) => !word.isCustom) ?? [];
  const cloudBase = cloud?.words.filter((word) => !word.isCustom) ?? [];
  const cloudIsNewer = Boolean(cloud && (!local || isoTime(cloudMetadata.wordBankUpdatedAt) > isoTime(localMetadata.wordBankUpdatedAt)));
  const primary: WordBank = cloudIsNewer ? (cloud ?? local!) : (local ?? cloud!);
  const baseWords = (cloudIsNewer ? cloudBase : localBase.length ? localBase : cloudBase)
    .sort((a, b) => a.displayOrder - b.displayOrder);
  const deleted = mergeTombstones(localMetadata.deletedCustomWordIds, cloudMetadata.deletedCustomWordIds);
  const customValues = new Map<string, { word: WordEntry; updatedAt?: string }>();
  const addCustomWords = (items: WordEntry[], bankUpdatedAt?: string) => {
    for (const word of items) {
      const updatedAt = newestWordTime(word, bankUpdatedAt);
      const existing = customValues.get(word.id);
      if (!existing || isNewerOrEqual(updatedAt, existing.updatedAt)) customValues.set(word.id, { word, updatedAt });
    }
  };
  addCustomWords(cloud?.words.filter((word) => word.isCustom) ?? [], cloudMetadata.wordBankUpdatedAt);
  addCustomWords(local?.words.filter((word) => word.isCustom) ?? [], localMetadata.wordBankUpdatedAt);
  const customWords = [...customValues.entries()]
    .filter(([id, item]) => isoTime(deleted[id]) < isoTime(item.updatedAt))
    .map(([, item]) => item.word)
    .sort((a, b) => isoTime(newestWordTime(a)) - isoTime(newestWordTime(b)) || a.headword.localeCompare(b.headword));
  const words = [...baseWords, ...customWords].map((word, index) => ({ ...word, displayOrder: index }));
  return { ...primary, wordCount: words.length, words };
}

function parseDriveSnapshot(value: unknown): DriveSyncSnapshot {
  if (!value || typeof value !== "object") throw new Error("Google Drive 中的同步文件无法读取");
  const snapshot = value as Partial<DriveSyncSnapshot>;
  if (snapshot.schemaVersion !== DRIVE_SYNC_SCHEMA || snapshot.kind !== "drive-sync" || !Array.isArray(snapshot.progress) || !Array.isArray(snapshot.articles) || !snapshot.metadata) {
    throw new Error("Google Drive 中的同步文件版本不受支持");
  }
  return snapshot as DriveSyncSnapshot;
}

export function mergeDriveSnapshots(local: DriveSyncSnapshot, cloud: DriveSyncSnapshot): DriveSyncSnapshot {
  const deletedRecordIds = mergeTombstones(local.metadata.deletedRecordIds, cloud.metadata.deletedRecordIds);
  const deletedArticleIds = mergeTombstones(local.metadata.deletedArticleIds, cloud.metadata.deletedArticleIds);
  const deletedCustomWordIds = mergeTombstones(local.metadata.deletedCustomWordIds, cloud.metadata.deletedCustomWordIds);
  const wordBankUpdatedAt = later(local.metadata.wordBankUpdatedAt, cloud.metadata.wordBankUpdatedAt);
  const settingsUpdatedAt = later(local.metadata.settingsUpdatedAt, cloud.metadata.settingsUpdatedAt);
  const cloudSettingsAreNewer = isoTime(cloud.metadata.settingsUpdatedAt) > isoTime(local.metadata.settingsUpdatedAt);
  return {
    schemaVersion: DRIVE_SYNC_SCHEMA,
    kind: "drive-sync",
    updatedAt: new Date().toISOString(),
    wordBank: mergeWordBanks(local.wordBank, cloud.wordBank, local.metadata, cloud.metadata),
    progress: mergeCollection(local.progress, cloud.progress, (record) => record.wordId, newestRecordTime, deletedRecordIds),
    articles: mergeCollection(local.articles, cloud.articles, (article) => article.id, newestArticleTime, deletedArticleIds)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    settings: cloudSettingsAreNewer ? cloud.settings : local.settings ?? cloud.settings,
    metadata: {
      deviceId: local.metadata.deviceId,
      wordBankUpdatedAt,
      settingsUpdatedAt,
      deletedRecordIds,
      deletedArticleIds,
      deletedCustomWordIds,
    },
  };
}

function loadGoogleIdentityApi(): Promise<GoogleIdentityApi> {
  if (window.google?.accounts.oauth2) return Promise.resolve(window.google);
  if (googleScriptPromise) return googleScriptPromise;
  googleScriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GOOGLE_IDENTITY_SCRIPT}"]`);
    const script = existing ?? document.createElement("script");
    const finish = () => window.google?.accounts.oauth2 ? resolve(window.google) : reject(new Error("Google 登录服务未能加载"));
    script.addEventListener("load", finish, { once: true });
    script.addEventListener("error", () => reject(new Error("无法连接 Google 登录服务，请检查网络后重试")), { once: true });
    if (!existing) {
      script.src = GOOGLE_IDENTITY_SCRIPT;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
  });
  return googleScriptPromise;
}

export async function requestGoogleDriveToken(): Promise<string> {
  const google = await loadGoogleIdentityApi();
  return new Promise((resolve, reject) => {
    const tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_DRIVE_CLIENT_ID,
      scope: GOOGLE_DRIVE_SCOPE,
      callback: (response) => {
        if (response.access_token) resolve(response.access_token);
        else reject(new Error(response.error_description || response.error || "Google Drive 授权未完成"));
      },
      error_callback: (error) => reject(new Error(error.type === "popup_closed" ? "你已取消 Google Drive 授权" : "Google Drive 授权未完成")),
    });
    tokenClient.requestAccessToken({ prompt: "consent" });
  });
}

async function driveError(response: Response): Promise<Error> {
  try {
    const value = await response.json() as { error?: { message?: string } };
    if (value.error?.message) return new Error(`Google Drive 同步失败：${value.error.message}`);
  } catch {
    // Keep a clear generic fallback when Google's response is not JSON.
  }
  return new Error(`Google Drive 同步失败（${response.status}）`);
}

async function findDriveFile(accessToken: string): Promise<{ id: string } | undefined> {
  const query = new URLSearchParams({
    spaces: "appDataFolder",
    q: `name='${DRIVE_FILE_NAME}' and trashed=false`,
    fields: "files(id)",
  });
  const response = await fetch(`${DRIVE_API}/files?${query}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!response.ok) throw await driveError(response);
  const value = await response.json() as { files?: Array<{ id: string }> };
  return value.files?.[0];
}

async function readDriveSnapshot(accessToken: string, fileId: string): Promise<DriveSyncSnapshot> {
  const response = await fetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!response.ok) throw await driveError(response);
  return parseDriveSnapshot(await response.json());
}

async function writeDriveSnapshot(accessToken: string, snapshot: DriveSyncSnapshot, fileId?: string): Promise<void> {
  const json = JSON.stringify(snapshot);
  if (fileId) {
    const response = await fetch(`${DRIVE_UPLOAD_API}/files/${encodeURIComponent(fileId)}?uploadType=media`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json; charset=UTF-8" },
      body: json,
    });
    if (!response.ok) throw await driveError(response);
    return;
  }
  const boundary = `miaomiao-${Math.random().toString(36).slice(2)}`;
  const body = [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    JSON.stringify({ name: DRIVE_FILE_NAME, parents: ["appDataFolder"] }),
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    json,
    `--${boundary}--`,
    "",
  ].join("\r\n");
  const response = await fetch(`${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": `multipart/related; boundary=${boundary}` },
    body,
  });
  if (!response.ok) throw await driveError(response);
}

export async function syncWithGoogleDrive(accessToken: string): Promise<DriveSyncResult> {
  const local = await makeDriveSyncSnapshot();
  const file = await findDriveFile(accessToken);
  const cloud = file ? await readDriveSnapshot(accessToken, file.id) : undefined;
  const merged = cloud ? mergeDriveSnapshots(local, cloud) : local;
  const lastSyncedAt = new Date().toISOString();
  const finalSnapshot: DriveSyncSnapshot = {
    ...merged,
    updatedAt: lastSyncedAt,
    metadata: { ...merged.metadata, lastSyncedAt },
  };
  await applyDriveSyncSnapshot(finalSnapshot);
  await writeDriveSnapshot(accessToken, finalSnapshot, file?.id);
  return { createdCloudFile: !file, mergedCloudChanges: Boolean(file), lastSyncedAt };
}
