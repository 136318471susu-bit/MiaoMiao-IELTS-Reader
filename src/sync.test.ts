import { mergeDriveSnapshots } from "./sync";
import { DRIVE_SYNC_SCHEMA, type DriveSyncSnapshot, type SyncMetadata, type WordBank, type WordEntry } from "./types";

const baseWord: WordEntry = {
  id: "base-1", headword: "anchor", originalHeadword: "anchor", partOfSpeech: "n.", meanings: ["锚"], rawPhonetic: "ˈæŋkə", derivedWords: [], synonyms: [], antonyms: [], similarWords: [], displayOrder: 0, needsReview: false,
};

function customWord(id: string, headword: string, createdAt: string): WordEntry {
  return { ...baseWord, id, headword, originalHeadword: headword, isCustom: true, createdAt, updatedAt: createdAt };
}

function bank(custom: WordEntry[] = []): WordBank {
  const words = [baseWord, ...custom].map((word, index) => ({ ...word, displayOrder: index }));
  return { schemaVersion: "1.0.0", generatedAt: "2026-08-01T00:00:00.000Z", sourceTitle: "test", wordCount: words.length, words };
}

function metadata(overrides: Partial<SyncMetadata> = {}): SyncMetadata {
  return { deviceId: "local-device", deletedRecordIds: {}, deletedArticleIds: {}, deletedCustomWordIds: {}, ...overrides };
}

function snapshot(overrides: Partial<DriveSyncSnapshot> = {}): DriveSyncSnapshot {
  return {
    schemaVersion: DRIVE_SYNC_SCHEMA,
    kind: "drive-sync",
    updatedAt: "2026-08-01T00:00:00.000Z",
    wordBank: bank(),
    progress: [],
    articles: [],
    settings: { pageSize: 12, screeningPage: 0, sort: "displayOrder", overviewIndex: 0, overviewFlaggedIndex: 0, overviewAutoPlay: true, overviewContinuousPlay: false, overviewPauseMs: 1500, overviewAccent: "uk" },
    metadata: metadata(),
    ...overrides,
  };
}

describe("Google Drive snapshot merge", () => {
  it("keeps custom words from both devices and the newest progress record", () => {
    const local = snapshot({
      wordBank: bank([customWord("custom-local", "cue", "2026-08-02T00:00:00.000Z")]),
      progress: [{ wordId: "base-1", status: "unknown", meaningRecognition: 0, listeningRecognition: 0, contextRecognition: 0, correctCount: 0, incorrectCount: 0, consecutiveCorrect: 0, intervalDays: 0, longestIntervalDays: 0, listeningCorrectCount: 0, mastered: false, recentlyWrong: true, reviewHistory: [], updatedAt: "2026-08-04T00:00:00.000Z" }],
      metadata: metadata({ wordBankUpdatedAt: "2026-08-02T00:00:00.000Z", settingsUpdatedAt: "2026-08-04T00:00:00.000Z" }),
    });
    const cloud = snapshot({
      wordBank: bank([customWord("custom-cloud", "rescue", "2026-08-03T00:00:00.000Z")]),
      progress: [{ wordId: "base-1", status: "fuzzy", meaningRecognition: 0, listeningRecognition: 0, contextRecognition: 0, correctCount: 0, incorrectCount: 0, consecutiveCorrect: 0, intervalDays: 0, longestIntervalDays: 0, listeningCorrectCount: 0, mastered: false, recentlyWrong: false, reviewHistory: [], updatedAt: "2026-08-03T00:00:00.000Z" }],
      metadata: metadata({ deviceId: "cloud-device", wordBankUpdatedAt: "2026-08-03T00:00:00.000Z", settingsUpdatedAt: "2026-08-03T00:00:00.000Z" }),
    });

    const merged = mergeDriveSnapshots(local, cloud);
    expect(merged.wordBank?.words.filter((word) => word.isCustom).map((word) => word.headword).sort()).toEqual(["cue", "rescue"]);
    expect(merged.progress[0].status).toBe("unknown");
    expect(merged.metadata.deviceId).toBe("local-device");
  });

  it("keeps deletion tombstones from reviving an old custom word or progress record", () => {
    const local = snapshot({
      wordBank: bank([customWord("custom-delete", "obsolete", "2026-08-02T00:00:00.000Z")]),
      progress: [{ wordId: "custom-delete", meaningRecognition: 0, listeningRecognition: 0, contextRecognition: 0, correctCount: 0, incorrectCount: 0, consecutiveCorrect: 0, intervalDays: 0, longestIntervalDays: 0, listeningCorrectCount: 0, mastered: false, recentlyWrong: false, reviewHistory: [], updatedAt: "2026-08-02T00:00:00.000Z" }],
    });
    const cloud = snapshot({
      wordBank: bank(),
      metadata: metadata({ deletedCustomWordIds: { "custom-delete": "2026-08-03T00:00:00.000Z" }, deletedRecordIds: { "custom-delete": "2026-08-03T00:00:00.000Z" } }),
    });

    const merged = mergeDriveSnapshots(local, cloud);
    expect(merged.wordBank?.words.find((word) => word.id === "custom-delete")).toBeUndefined();
    expect(merged.progress.find((record) => record.wordId === "custom-delete")).toBeUndefined();
  });
});
