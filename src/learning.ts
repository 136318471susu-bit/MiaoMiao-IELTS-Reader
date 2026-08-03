import type { LearningRecord, LearningStatus, ReviewFeedback, WordEntry } from "./types";

export function emptyRecord(wordId: string): LearningRecord {
  return {
    wordId,
    meaningRecognition: 0,
    listeningRecognition: 0,
    contextRecognition: 0,
    correctCount: 0,
    incorrectCount: 0,
    consecutiveCorrect: 0,
    intervalDays: 0,
    longestIntervalDays: 0,
    listeningCorrectCount: 0,
    mastered: false,
    recentlyWrong: false,
    reviewHistory: [],
  };
}

export function markStatus(record: LearningRecord | undefined, wordId: string, status: LearningStatus): LearningRecord {
  const current = record ? { ...record } : emptyRecord(wordId);
  return {
    ...current,
    status,
    initialStatus: current.initialStatus ?? status,
    nextReviewAt: status === "known" ? current.nextReviewAt : current.nextReviewAt ?? new Date().toISOString(),
  };
}

export function markOverviewWord(
  record: LearningRecord | undefined,
  wordId: string,
  flagged: boolean,
  now = new Date(),
): LearningRecord {
  const current = record ?? emptyRecord(wordId);
  return {
    ...current,
    overviewSeenAt: now.toISOString(),
    overviewFlagged: flagged,
  };
}

export function revealMeaning(record: LearningRecord | undefined, wordId: string): LearningRecord {
  if (record?.status) return record;
  return markStatus(record, wordId, "fuzzy");
}

export function completeScreeningPage(
  words: WordEntry[],
  records: Map<string, LearningRecord>,
): { records: LearningRecord[]; autoKnown: number; newlyKnown: string[] } {
  let autoKnown = 0;
  const newlyKnown: string[] = [];
  const next = words.map((word) => {
    const existing = records.get(word.id);
    if (existing?.status) return existing;
    autoKnown += 1;
    newlyKnown.push(word.id);
    return markStatus(existing, word.id, "known");
  });
  return { records: next, autoKnown, newlyKnown };
}

export function paginateWords<T>(words: T[], page: number, pageSize: 10 | 12 | 15): T[] {
  const safePage = Math.max(0, page);
  return words.slice(safePage * pageSize, (safePage + 1) * pageSize);
}

export function selectKnownAudit(newlyKnown: string[], random = Math.random): string | undefined {
  if (!newlyKnown.length || random() >= Math.min(1, newlyKnown.length * 0.05)) return undefined;
  return newlyKnown[Math.floor(random() * newlyKnown.length)];
}

export function scheduleReview(
  record: LearningRecord | undefined,
  wordId: string,
  feedback: ReviewFeedback,
  mode: "meaning" | "listening" | "context",
  now = new Date(),
): LearningRecord {
  const current = record ?? emptyRecord(wordId);
  const correct = feedback !== "forgot";
  const consecutiveCorrect = correct ? current.consecutiveCorrect + 1 : 0;
  let intervalDays = feedback === "forgot" ? 1 : feedback === "slow" ? 3 : 7;
  if (feedback === "instant" && consecutiveCorrect >= 2) intervalDays = 14;
  if (feedback === "instant" && consecutiveCorrect >= 3) intervalDays = 30;
  const next = new Date(now);
  next.setDate(next.getDate() + intervalDays);
  const correctCount = current.correctCount + (correct ? 1 : 0);
  const listeningCorrectCount = current.listeningCorrectCount + (correct && mode === "listening" ? 1 : 0);
  const longestIntervalDays = Math.max(current.longestIntervalDays, intervalDays);
  return {
    ...current,
    status: current.status === "known" && !correct ? (mode === "listening" ? "listening" : "fuzzy") : current.status,
    lastReviewedAt: now.toISOString(),
    nextReviewAt: next.toISOString(),
    correctCount,
    incorrectCount: current.incorrectCount + (correct ? 0 : 1),
    consecutiveCorrect,
    intervalDays,
    longestIntervalDays,
    listeningCorrectCount,
    meaningRecognition: current.meaningRecognition + (correct && mode === "meaning" ? 1 : 0),
    listeningRecognition: current.listeningRecognition + (correct && mode === "listening" ? 1 : 0),
    contextRecognition: current.contextRecognition + (correct && mode === "context" ? 1 : 0),
    recentlyWrong: !correct,
    mastered: correctCount >= 3 && listeningCorrectCount >= 1 && longestIntervalDays >= 14,
    reviewHistory: [
      ...current.reviewHistory,
      { at: now.toISOString(), feedback, correct, mode },
    ].slice(-100),
  };
}

export function dueNow(record: LearningRecord, now = new Date()): boolean {
  return Boolean(record.nextReviewAt && new Date(record.nextReviewAt) <= now);
}

export function statusLabel(status?: LearningStatus): string {
  return status === "known"
    ? "已认识"
    : status === "fuzzy"
      ? "模糊"
      : status === "unknown"
        ? "不认识"
        : status === "listening"
          ? "看得懂但听不出"
          : "未筛选";
}
