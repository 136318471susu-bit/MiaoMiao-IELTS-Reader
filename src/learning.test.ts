import sample from "../public/sample-word-bank.json";
import { completeScreeningPage, emptyRecord, markOverviewWord, markStatus, paginateWords, revealMeaning, scheduleReview } from "./learning";
import type { LearningRecord, WordEntry } from "./types";

const words = Array.from({ length: 30 }, (_, index) => ({ id: `w${index}` })) as WordEntry[];

describe("screening and review rules", () => {
  it.each([10, 12, 15] as const)("paginates %i words", (pageSize) => {
    expect(paginateWords(words, 0, pageSize)).toHaveLength(pageSize);
  });

  it("marks a revealed unclassified word as fuzzy", () => {
    expect(revealMeaning(undefined, "w1").status).toBe("fuzzy");
    expect(revealMeaning(markStatus(undefined, "w1", "known"), "w1").status).toBe("known");
  });

  it("assigns unmarked words to known without overwriting explicit states", () => {
    const explicit = markStatus(undefined, sample.words[0].id, "unknown");
    const map = new Map<string, LearningRecord>([[explicit.wordId, explicit]]);
    const result = completeScreeningPage(sample.words as WordEntry[], map);
    expect(result.autoKnown).toBe(5);
    expect(result.records[0].status).toBe("unknown");
    expect(result.records.slice(1).every((record) => record.status === "known")).toBe(true);
  });

  it("keeps overview marks separate from screening results", () => {
    const now = new Date("2026-08-03T00:00:00Z");
    const flagged = markOverviewWord(undefined, "w1", true, now);
    expect(flagged.overviewFlagged).toBe(true);
    expect(flagged.overviewSeenAt).toBe(now.toISOString());
    expect(flagged.status).toBeUndefined();

    const screened = markStatus(flagged, "w1", "known");
    const cleared = markOverviewWord(screened, "w1", false, now);
    expect(cleared.overviewFlagged).toBe(false);
    expect(cleared.status).toBe("known");
  });

  it("uses 1, 3, 7 then 14 and 30 day intervals", () => {
    const start = new Date("2026-08-03T00:00:00Z");
    expect(scheduleReview(undefined, "w", "forgot", "meaning", start).intervalDays).toBe(1);
    expect(scheduleReview(undefined, "w", "slow", "meaning", start).intervalDays).toBe(3);
    const first = scheduleReview(emptyRecord("w"), "w", "instant", "listening", start);
    const second = scheduleReview(first, "w", "instant", "meaning", start);
    const third = scheduleReview(second, "w", "instant", "meaning", start);
    expect(first.intervalDays).toBe(7);
    expect(second.intervalDays).toBe(14);
    expect(third.intervalDays).toBe(30);
    expect(third.mastered).toBe(true);
  });
});
