import sample from "../public/sample-word-bank.json";
import { getProgress, getWordBank, makeFullBackup, resetAllData, restoreBackup, saveRecords, saveWordBank } from "./db";
import { markStatus } from "./learning";
import { validateWordBank } from "./validation";

describe("IndexedDB persistence and backup", () => {
  beforeEach(async () => {
    await resetAllData();
  });

  it("keeps an imported word bank and progress across reads", async () => {
    const bank = validateWordBank(sample);
    await saveWordBank(bank);
    await saveRecords([markStatus(undefined, bank.words[0].id, "fuzzy")]);
    expect((await getWordBank())?.wordCount).toBe(6);
    expect((await getProgress())[0].status).toBe("fuzzy");
  });

  it("restores a complete backup atomically", async () => {
    const bank = validateWordBank(sample);
    await saveWordBank(bank);
    await saveRecords([markStatus(undefined, bank.words[1].id, "unknown")]);
    const backup = await makeFullBackup();
    await resetAllData();
    expect(await getWordBank()).toBeUndefined();
    await restoreBackup(backup);
    expect((await getWordBank())?.wordCount).toBe(6);
    expect((await getProgress())[0].status).toBe("unknown");
  });
});
