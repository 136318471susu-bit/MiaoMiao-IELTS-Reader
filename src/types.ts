export const WORD_BANK_SCHEMA = "1.0.0";
export const BACKUP_SCHEMA = "1.0.0";
export const DRIVE_SYNC_SCHEMA = "1.0.0";

export type LearningStatus = "known" | "fuzzy" | "unknown" | "listening";
export type ReviewFeedback = "forgot" | "slow" | "instant";

export interface WordEntry {
  id: string;
  headword: string;
  originalHeadword: string;
  partOfSpeech: string;
  meanings: string[];
  rawPhonetic: string;
  derivedWords: string[];
  synonyms: string[];
  antonyms: string[];
  similarWords: string[];
  displayOrder: number;
  needsReview: boolean;
  isCustom?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface WordBank {
  schemaVersion: string;
  generatedAt: string;
  sourceTitle: string;
  wordCount: number;
  words: WordEntry[];
}

export interface ReviewEvent {
  at: string;
  feedback: ReviewFeedback;
  correct: boolean;
  mode: "meaning" | "listening" | "context";
}

export interface LearningRecord {
  wordId: string;
  overviewSeenAt?: string;
  overviewFlagged?: boolean;
  status?: LearningStatus;
  initialStatus?: LearningStatus;
  meaningRecognition: number;
  listeningRecognition: number;
  contextRecognition: number;
  lastReviewedAt?: string;
  nextReviewAt?: string;
  correctCount: number;
  incorrectCount: number;
  consecutiveCorrect: number;
  intervalDays: number;
  longestIntervalDays: number;
  listeningCorrectCount: number;
  mastered: boolean;
  recentlyWrong: boolean;
  reviewHistory: ReviewEvent[];
  updatedAt?: string;
}

export interface ReadingQuestion {
  id: string;
  type: "meaning" | "fill";
  prompt: string;
  options?: string[];
  answer: string;
  targetWord?: string;
}

export interface ReadingArticle {
  id: string;
  createdAt: string;
  updatedAt?: string;
  title: string;
  body: string;
  targetWords: string[];
  translations: Array<{ english: string; chinese: string }>;
  questions: ReadingQuestion[];
}

export interface AppSettings {
  pageSize: 10 | 12 | 15;
  screeningPage: number;
  sort: "displayOrder" | "alphabetical";
  overviewIndex: number;
  overviewFlaggedIndex: number;
  overviewAutoPlay: boolean;
  overviewContinuousPlay: boolean;
  overviewPauseMs: 500 | 1500 | 3000;
  overviewAccent: "uk" | "us";
}

export interface FullBackup {
  schemaVersion: string;
  exportedAt: string;
  kind: "full";
  wordBank: WordBank;
  progress: LearningRecord[];
  articles: ReadingArticle[];
  settings: AppSettings;
}

export interface ProgressBackup {
  schemaVersion: string;
  exportedAt: string;
  kind: "progress";
  progress: LearningRecord[];
  settings: AppSettings;
}

export interface SyncMetadata {
  deviceId: string;
  wordBankUpdatedAt?: string;
  settingsUpdatedAt?: string;
  deletedRecordIds: Record<string, string>;
  deletedArticleIds: Record<string, string>;
  deletedCustomWordIds: Record<string, string>;
  lastSyncedAt?: string;
}

export interface DriveSyncSnapshot {
  schemaVersion: string;
  kind: "drive-sync";
  updatedAt: string;
  wordBank?: WordBank;
  progress: LearningRecord[];
  articles: ReadingArticle[];
  settings?: AppSettings;
  metadata: SyncMetadata;
}
