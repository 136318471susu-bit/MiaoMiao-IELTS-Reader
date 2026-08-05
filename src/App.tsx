import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type MouseEvent } from "react";
import { buildReadingPrompt, parseArticleResult, splitHighlightedText } from "./ai";
import { lookupWord } from "./dictionary";
import {
  deleteArticle,
  deleteRecord,
  downloadJson,
  getArticles,
  getProgress,
  getSettings,
  getWordBank,
  getSyncMetadata,
  markCustomWordDeleted,
  makeFullBackup,
  makeProgressBackup,
  resetAllData,
  restoreBackup,
  saveArticle,
  saveRecords,
  saveSettings,
  saveWordBank,
} from "./db";
import { requestGoogleDriveToken, syncWithGoogleDrive } from "./sync";
import {
  completeScreeningPage,
  dueNow,
  markStatus,
  markOverviewWord,
  paginateWords,
  revealMeaning,
  scheduleReview,
  selectKnownAudit,
  statusLabel,
} from "./learning";
import { safePhonetic, readJsonFile, validateBackup, validateWordBank } from "./validation";
import { speak, type Accent } from "./speech";
import type {
  AppSettings,
  LearningRecord,
  LearningStatus,
  ReadingArticle,
  ReviewFeedback,
  WordBank,
  WordEntry,
} from "./types";

type Tab = "today" | "overview" | "screen" | "listen" | "words" | "progress";
interface CustomWordDraft {
  headword: string;
  meanings: string[];
  partOfSpeech: string;
  rawPhonetic: string;
}
const TABS: Array<{ id: Tab; label: string; icon: string }> = [
  { id: "today", label: "今日", icon: "⌂" },
  { id: "overview", label: "过词", icon: "▶" },
  { id: "screen", label: "筛词", icon: "✓" },
  { id: "listen", label: "听读", icon: "◉" },
  { id: "words", label: "词库", icon: "Aa" },
  { id: "progress", label: "进度", icon: "↗" },
];
const STATUS_OPTIONS: Array<{ id: LearningStatus; label: string; short: string }> = [
  { id: "known", label: "已认识", short: "认识" },
  { id: "fuzzy", label: "模糊", short: "模糊" },
  { id: "unknown", label: "不认识", short: "不认识" },
  { id: "listening", label: "看得懂但听不出", short: "听不出" },
];
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

function App() {
  const [bank, setBank] = useState<WordBank>();
  const [records, setRecords] = useState<Map<string, LearningRecord>>(new Map());
  const [articles, setArticles] = useState<ReadingArticle[]>([]);
  const [settings, setSettingsState] = useState<AppSettings>({
    pageSize: 12,
    screeningPage: 0,
    sort: "displayOrder",
    overviewIndex: 0,
    overviewFlaggedIndex: 0,
    overviewAutoPlay: true,
    overviewContinuousPlay: false,
    overviewPauseMs: 1500,
    overviewAccent: "uk",
  });
  const [tab, setTab] = useState<Tab>("today");
  const [detailWord, setDetailWord] = useState<WordEntry>();
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [auditWord, setAuditWord] = useState<WordEntry>();
  const [customWordSeed, setCustomWordSeed] = useState<string | null>(null);
  const [driveConnected, setDriveConnected] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>();
  const driveTokenRef = useRef<string | undefined>(undefined);
  const syncingRef = useRef(false);
  const syncTimerRef = useRef<number | undefined>(undefined);

  const refresh = async () => {
    const [loadedBank, progress, loadedArticles, loadedSettings, syncMetadata] = await Promise.all([
      getWordBank(), getProgress(), getArticles(), getSettings(), getSyncMetadata(),
    ]);
    setBank(loadedBank);
    setRecords(new Map(progress.map((record) => [record.wordId, record])));
    setArticles(loadedArticles);
    setSettingsState(loadedSettings);
    setLastSyncedAt(syncMetadata.lastSyncedAt);
  };

  useEffect(() => {
    refresh().catch((error: Error) => setMessage(error.message)).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), 5000);
    return () => window.clearTimeout(timer);
  }, [message]);

  useEffect(() => () => {
    if (syncTimerRef.current !== undefined) window.clearTimeout(syncTimerRef.current);
  }, []);

  const syncCurrentDevice = async (announce = false) => {
    const token = driveTokenRef.current;
    if (!token || syncingRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    try {
      const result = await syncWithGoogleDrive(token);
      await refresh();
      setLastSyncedAt(result.lastSyncedAt);
      if (announce) setMessage(result.createdCloudFile ? "已连接 Google Drive，并创建了你的同步副本" : "Google Drive 同步完成，已合并另一台设备的最新记录");
    } catch (error) {
      if (announce) setMessage(error instanceof Error ? error.message : "Google Drive 同步失败，请稍后重试");
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  };

  const queueDriveSync = () => {
    if (!driveTokenRef.current) return;
    if (syncTimerRef.current !== undefined) window.clearTimeout(syncTimerRef.current);
    syncTimerRef.current = window.setTimeout(() => {
      syncTimerRef.current = undefined;
      void syncCurrentDevice(false);
    }, 2800);
  };

  const connectGoogleDrive = async () => {
    try {
      setSyncing(true);
      driveTokenRef.current = await requestGoogleDriveToken();
      setDriveConnected(true);
      setSyncing(false);
      await syncCurrentDevice(true);
    } catch (error) {
      setSyncing(false);
      setMessage(error instanceof Error ? error.message : "Google Drive 授权未完成");
    }
  };

  const disconnectGoogleDrive = () => {
    driveTokenRef.current = undefined;
    if (syncTimerRef.current !== undefined) window.clearTimeout(syncTimerRef.current);
    syncTimerRef.current = undefined;
    setDriveConnected(false);
    setMessage("已断开本次 Google Drive 连接；你的本机数据仍然保留");
  };

  const updateSettings = async (next: AppSettings) => {
    setSettingsState(next);
    await saveSettings(next);
    queueDriveSync();
  };

  const updateRecord = async (record: LearningRecord) => {
    setRecords((current) => new Map(current).set(record.wordId, record));
    await saveRecords([record]);
    queueDriveSync();
  };

  const updateManyRecords = async (items: LearningRecord[]) => {
    setRecords((current) => {
      const next = new Map(current);
      items.forEach((item) => next.set(item.wordId, item));
      return next;
    });
    await saveRecords(items);
    queueDriveSync();
  };

  const handleBankFile = async (file: File) => {
    try {
      let next = validateWordBank(await readJsonFile(file));
      const customWords = bank?.words.filter((word) => word.isCustom) ?? [];
      if (customWords.length) {
        const customHeadwords = new Set(customWords.map((word) => word.headword.toLowerCase()));
        const importedWords = next.words.filter((word) => !customHeadwords.has(word.headword.toLowerCase()));
        const startOrder = importedWords.reduce((maximum, word) => Math.max(maximum, word.displayOrder), -1) + 1;
        const words = [
          ...importedWords,
          ...customWords.map((word, index) => ({ ...word, displayOrder: startOrder + index })),
        ];
        next = { ...next, wordCount: words.length, words };
      }
      if (bank) {
        if (!window.confirm(`已存在 ${bank.wordCount} 个词。要检查并准备替换词库吗？现有学习记录和你手动添加的词都会保留。`)) return;
        if (!window.confirm(`再次确认：用 ${next.wordCount} 个词的新词库替换当前词库？`)) return;
      }
      await saveWordBank(next);
      await refresh();
      queueDriveSync();
      setMessage(`导入成功：${next.wordCount} 个词，其中 ${next.words.filter((word) => word.needsReview).length} 个待复核${customWords.length ? `；已保留 ${customWords.length} 个自定义词` : ""}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "词库导入失败，原数据未改变");
    }
  };

  const loadSample = async () => {
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}sample-word-bank.json`);
      if (!response.ok) throw new Error("示例词库加载失败");
      const sample = validateWordBank(await response.json());
      await saveWordBank(sample);
      await refresh();
      queueDriveSync();
      setMessage("示例词库已导入，可以体验全部功能");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "示例词库加载失败");
    }
  };

  const openWord = async (word: WordEntry) => {
    const existing = records.get(word.id);
    if (!existing?.status) await updateRecord(revealMeaning(existing, word.id));
    setDetailWord(word);
  };

  const addCustomWord = async (draft: CustomWordDraft) => {
    if (!bank) return;
    const normalizedHeadword = draft.headword.trim().toLowerCase();
    const duplicate = bank.words.find((word) => word.headword.toLowerCase() === normalizedHeadword);
    if (duplicate) throw new Error(`“${normalizedHeadword}”已经在词库中`);
    const id = `custom-${typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
    const entry: WordEntry = {
      id,
      headword: normalizedHeadword,
      originalHeadword: draft.headword.trim(),
      partOfSpeech: draft.partOfSpeech.trim(),
      meanings: draft.meanings,
      rawPhonetic: draft.rawPhonetic.trim(),
      derivedWords: [],
      synonyms: [],
      antonyms: [],
      similarWords: [],
      displayOrder: bank.words.reduce((maximum, word) => Math.max(maximum, word.displayOrder), -1) + 1,
      needsReview: false,
      isCustom: true,
      createdAt: new Date().toISOString(),
    };
    const nextBank = { ...bank, wordCount: bank.words.length + 1, words: [...bank.words, entry] };
    await saveWordBank(nextBank);
    setBank(nextBank);
    await updateRecord(markOverviewWord(undefined, entry.id, true));
    queueDriveSync();
    setCustomWordSeed(null);
    setMessage(`已添加 ${entry.headword}，并放入“过词标记”`);
  };

  const deleteCustomWord = async (word: WordEntry) => {
    if (!bank || !word.isCustom) return;
    if (!window.confirm(`确定删除你添加的单词“${word.headword}”吗？对应学习记录也会删除。`)) return;
    const words = bank.words.filter((item) => item.id !== word.id);
    const nextBank = { ...bank, wordCount: words.length, words };
    await deleteRecord(word.id);
    await markCustomWordDeleted(word.id);
    await saveWordBank(nextBank);
    setBank(nextBank);
    setRecords((current) => {
      const next = new Map(current);
      next.delete(word.id);
      return next;
    });
    setDetailWord(undefined);
    queueDriveSync();
    setMessage(`已删除自定义单词 ${word.headword}`);
  };

  if (loading) return <div className="loading-screen"><span className="logo-mark">M</span><p>正在打开妙妙雅思听读器…</p></div>;
  if (!bank) return <ImportScreen onFile={handleBankFile} onSample={loadSample} onConnectDrive={connectGoogleDrive} connecting={syncing} message={message} />;

  const words = bank.words;
  const screened = [...records.values()].filter((record) => record.status).length;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand"><span className="logo-mark small">M</span><div><strong>妙妙雅思听读器</strong><small>{screened}/{words.length} 已筛</small></div></div>
        <span className="local-badge">{driveConnected ? "Google Drive 已连接" : "数据保存在本机"}</span>
      </header>

      <main className="main-content">
        {tab === "today" && <TodayScreen words={words} records={records} onTab={setTab} onUpdate={updateRecord} onOpenWord={openWord} />}
        {tab === "overview" && (
          <OverviewScreen
            words={words}
            records={records}
            settings={settings}
            onSettings={updateSettings}
            onUpdate={updateRecord}
            onTab={setTab}
            onMessage={setMessage}
          />
        )}
        {tab === "screen" && (
          <ScreeningScreen
            words={words}
            records={records}
            settings={settings}
            onSettings={updateSettings}
            onUpdate={updateRecord}
            onUpdateMany={updateManyRecords}
            onOpenWord={openWord}
            onAudit={(word) => setAuditWord(word)}
            onTab={setTab}
          />
        )}
        {tab === "listen" && (
          <ListeningScreen
            words={words}
            records={records}
            articles={articles}
            onOpenWord={openWord}
            onUpdate={updateRecord}
            onMessage={setMessage}
            onArticles={(next) => { setArticles(next); queueDriveSync(); }}
          />
        )}
        {tab === "words" && <DictionaryScreen words={words} records={records} settings={settings} onSettings={updateSettings} onOpenWord={openWord} onBankFile={handleBankFile} onAddWord={setCustomWordSeed} />}
        {tab === "progress" && (
          <ProgressScreen
            bank={bank}
            records={records}
            articles={articles}
            settings={settings}
            driveConnected={driveConnected}
            syncing={syncing}
            lastSyncedAt={lastSyncedAt}
            onConnectDrive={connectGoogleDrive}
            onSyncNow={() => syncCurrentDevice(true)}
            onDisconnectDrive={disconnectGoogleDrive}
            onBankFile={handleBankFile}
            onRestore={async (file) => {
              try {
                const backup = validateBackup(await readJsonFile(file));
                if (!window.confirm("恢复备份会替换对应的本地数据，是否继续检查？")) return;
                if (!window.confirm("再次确认恢复这个备份？验证失败时原数据不会改变。")) return;
                await restoreBackup(backup);
                await refresh();
                queueDriveSync();
                setMessage("备份恢复成功");
              } catch (error) {
                setMessage(error instanceof Error ? error.message : "恢复失败，原数据未改变");
              }
            }}
            onReset={async () => {
              if (!window.confirm("重置会清除当前浏览器里的词库、学习记录和短文。是否继续？")) return;
              if (!window.confirm("这是最后一次确认：确定清除本机数据？建议先导出完整备份。")) return;
              await resetAllData();
              disconnectGoogleDrive();
              setBank(undefined);
              setRecords(new Map());
            }}
            onMessage={setMessage}
          />
        )}
      </main>

      <nav className="bottom-nav" aria-label="主导航">
        {TABS.map((item) => (
          <button key={item.id} className={tab === item.id ? "active" : ""} onClick={() => setTab(item.id)} aria-current={tab === item.id ? "page" : undefined}>
            <span>{item.icon}</span>{item.label}
          </button>
        ))}
      </nav>

      {detailWord && (
        <WordDrawer
          word={detailWord}
          record={records.get(detailWord.id)}
          onClose={() => setDetailWord(undefined)}
          onStatus={(status) => updateRecord(markStatus(records.get(detailWord.id), detailWord.id, status))}
          onMessage={setMessage}
          onDelete={detailWord.isCustom ? () => deleteCustomWord(detailWord) : undefined}
        />
      )}
      {auditWord && (
        <AuditModal
          word={auditWord}
          allWords={words}
          onClose={() => setAuditWord(undefined)}
          onFail={async () => {
            await updateRecord(markStatus(records.get(auditWord.id), auditWord.id, "listening"));
            setAuditWord(undefined);
            setMessage(`${auditWord.headword} 已调整为“看得懂但听不出”`);
          }}
          onMessage={setMessage}
        />
      )}
      {customWordSeed !== null && (
        <CustomWordModal
          initialHeadword={customWordSeed}
          onClose={() => setCustomWordSeed(null)}
          onSave={addCustomWord}
        />
      )}
      {message && <div className="toast" role="status">{message}</div>}
    </div>
  );
}

function ImportScreen({ onFile, onSample, onConnectDrive, connecting, message }: {
  onFile: (file: File) => void; onSample: () => void; onConnectDrive: () => void; connecting: boolean; message: string;
}) {
  return (
    <main className="import-page">
      <section className="import-card">
        <span className="logo-mark hero">M</span>
        <p className="eyebrow">MiaoMiao IELTS Reader</p>
        <h1>先找出真正需要学的词</h1>
        <p className="lead">快速浏览整份词表，跳过熟词，把模糊、陌生和“看得懂但听不出”的词留给复习。</p>
        <div className="empty-state"><strong>尚未导入私人词库</strong><span>选择电脑或手机文件中的 JSON，验证通过后只会写入当前浏览器。</span></div>
        <label className="primary-button file-button">选择私人词库 JSON<input type="file" accept="application/json,.json" onChange={(event) => event.target.files?.[0] && onFile(event.target.files[0])} /></label>
        <button className="drive-connect-button" onClick={onConnectDrive} disabled={connecting}>{connecting ? "正在连接 Google Drive…" : "从 Google Drive 恢复我的词库"}</button>
        <button className="secondary-button full" onClick={onSample}>先用 6 个通用测试词体验</button>
        {message && <p className="inline-error" role="alert">{message}</p>}
        <div className="privacy-note"><strong>可选择 Google Drive 同步</strong><p>连接同一个 Google 账号后，可以恢复词库并合并学习记录；未连接时，数据只保存在本机。</p></div>
      </section>
    </main>
  );
}

function TodayScreen({ words, records, onTab, onUpdate, onOpenWord }: {
  words: WordEntry[]; records: Map<string, LearningRecord>; onTab: (tab: Tab) => void;
  onUpdate: (record: LearningRecord) => Promise<void>; onOpenWord: (word: WordEntry) => void;
}) {
  const [reviewIndex, setReviewIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [listeningMode, setListeningMode] = useState(false);
  const [fiveMode, setFiveMode] = useState(false);
  const allDue = words.filter((word) => { const record = records.get(word.id); return record && dueNow(record); });
  const due = fiveMode ? allDue.slice(0, 5) : allDue;
  const screened = [...records.values()].filter((record) => record.status).length;
  const overviewSeen = words.filter((word) => records.get(word.id)?.overviewSeenAt).length;
  const overviewFlagged = words.filter((word) => records.get(word.id)?.overviewFlagged).length;
  const overviewComplete = overviewSeen === words.length;
  const targets = words.filter((word) => ["unknown", "fuzzy", "listening"].includes(records.get(word.id)?.status ?? "")).slice(0, 6);
  const current = due[reviewIndex];
  const estimate = Math.max(5, Math.ceil((due.length * 0.6 + Math.min(12, words.length - screened) * 0.25)));

  const feedback = async (value: ReviewFeedback) => {
    if (!current) return;
    await onUpdate(scheduleReview(records.get(current.id), current.id, value, listeningMode ? "listening" : "meaning"));
    setRevealed(false);
    setListeningMode(false);
    setReviewIndex(0);
  };

  return (
    <div className="screen-stack">
      <section className="welcome-panel"><p className="eyebrow">今天，轻松一点</p><h1>{overviewComplete ? (allDue.length ? `有 ${allDue.length} 个词到期复习` : "今天没有到期压力") : `先整体过词：${overviewSeen} / ${words.length}`}</h1><p>{overviewComplete ? `预计 ${estimate} 分钟完成。整体过词已完成，可以用筛词检验效果。` : "单词会逐个自动朗读；看不懂就做标记，下次只看标记词。完成一轮后再筛词测验。"}</p><div className="metric-row"><div><strong>{overviewSeen}</strong><span>已整体过词</span></div><div><strong>{overviewFlagged}</strong><span>待再看</span></div><div><strong>{words.length - screened}</strong><span>待筛词</span></div></div></section>
      {current ? (
        <section className="review-card">
          <div className="section-heading"><div><span className="pill">复习 {Math.min(reviewIndex + 1, due.length)}/{due.length}</span><h2>{listeningMode ? "听音辨义" : current.headword}</h2></div><button className="text-button" onClick={() => onOpenWord(current)}>详情</button></div>
          {listeningMode ? <button className="audio-orb" onClick={() => speak(current.headword, "uk", 0.86)}>▶ 播放单词</button> : <p className="part-of-speech">{current.partOfSpeech || "词性待复核"}</p>}
          {!revealed ? <div className="review-actions"><button className="secondary-button" onClick={() => { setListeningMode(true); speak(current.headword, "uk", 0.86); }}>改为听音</button><button className="primary-button" onClick={() => setRevealed(true)}>显示答案</button></div> : <><div className="answer-box">{current.meanings.join("；")}</div><div className="feedback-grid"><button onClick={() => feedback("forgot")}>忘了<small>1 天后</small></button><button onClick={() => feedback("slow")}>想了很久<small>3 天后</small></button><button onClick={() => feedback("instant")}>秒懂<small>7 天起</small></button></div></>}
        </section>
      ) : <section className="calm-card"><span>✓</span><div><h2>到期复习已完成</h2><p>可以继续筛一页新词，或者用薄弱词生成今天的听读短文。</p></div></section>}
      <div className="two-actions"><button className="primary-button" onClick={() => onTab(overviewComplete ? "screen" : "overview")}>{overviewComplete ? "开始筛词测验" : "继续整体过词"}</button><button className="secondary-button" onClick={() => onTab("listen")}>准备听读</button></div>
      <button className="five-minute" onClick={() => allDue.length ? setFiveMode(true) : onTab("screen")}><strong>{fiveMode ? "5 分钟模式已开启" : "今天只练 5 分钟"}</strong><span>最多复习 5 个到期词，不记录连续打卡</span></button>
    </div>
  );
}

type OverviewMode = "all" | "flagged" | "letter";

function OverviewScreen({ words, records, settings, onSettings, onUpdate, onTab, onMessage }: {
  words: WordEntry[];
  records: Map<string, LearningRecord>;
  settings: AppSettings;
  onSettings: (settings: AppSettings) => Promise<void>;
  onUpdate: (record: LearningRecord) => Promise<void>;
  onTab: (tab: Tab) => void;
  onMessage: (value: string) => void;
}) {
  const [mode, setMode] = useState<OverviewMode>("all");
  const [activeLetter, setActiveLetter] = useState("");
  const [letterIndex, setLetterIndex] = useState(0);
  const [playbackPaused, setPlaybackPaused] = useState(false);
  const [playbackCycle, setPlaybackCycle] = useState(0);
  const continuousTimerRef = useRef<number | undefined>(undefined);
  const playbackPausedRef = useRef(false);
  const pendingAdvanceRef = useRef(false);
  const flaggedWords = useMemo(() => words.filter((word) => records.get(word.id)?.overviewFlagged), [words, records]);
  const letterCounts = useMemo(() => new Map(ALPHABET.map((letter) => [letter, words.filter((word) => word.headword.toUpperCase().startsWith(letter)).length])), [words]);
  const letterWords = useMemo(() => activeLetter ? words.filter((word) => word.headword.toUpperCase().startsWith(activeLetter)) : [], [words, activeLetter]);
  const reviewWords = mode === "all" ? words : mode === "flagged" ? flaggedWords : letterWords;
  const storedIndex = mode === "all" ? settings.overviewIndex : mode === "flagged" ? settings.overviewFlaggedIndex : letterIndex;
  const listFinished = mode !== "flagged" && reviewWords.length > 0 && storedIndex >= reviewWords.length;
  const currentIndex = mode === "flagged" && reviewWords.length
    ? storedIndex % reviewWords.length
    : Math.max(0, Math.min(storedIndex, Math.max(0, reviewWords.length - 1)));
  const current = listFinished ? undefined : reviewWords[currentIndex];
  const seenCount = words.filter((word) => records.get(word.id)?.overviewSeenAt).length;

  const play = (word = current, accent = settings.overviewAccent, onEnd?: () => void) => {
    if (!word) return;
    const error = speak(word.headword, accent, 0.88, onEnd);
    if (error) onMessage(error);
  };

  const saveIndex = async (next: number) => {
    if (mode === "letter") {
      setLetterIndex(next);
      return;
    }
    await onSettings(mode === "all" ? { ...settings, overviewIndex: next } : { ...settings, overviewFlaggedIndex: next });
  };

  const move = async (delta: number) => {
    if (!reviewWords.length) return;
    if (mode === "flagged") await saveIndex((currentIndex + delta + reviewWords.length) % reviewWords.length);
    else await saveIndex(Math.max(0, Math.min(currentIndex + delta, reviewWords.length - 1)));
  };

  const markAndContinue = async (flagged: boolean) => {
    if (!current) return;
    await onUpdate(markOverviewWord(records.get(current.id), current.id, flagged));
    if (mode === "all") {
      await saveIndex(Math.min(currentIndex + 1, words.length));
      return;
    }
    if (mode === "letter") {
      await saveIndex(Math.min(currentIndex + 1, reviewWords.length));
      return;
    }
    const remainingCount = reviewWords.length - (flagged ? 0 : 1);
    await saveIndex(remainingCount > 0 ? (flagged ? (currentIndex + 1) % remainingCount : currentIndex % remainingCount) : 0);
  };

  const switchMode = async (nextMode: "all" | "flagged") => {
    setMode(nextMode);
    setActiveLetter("");
    if (nextMode === "flagged" && flaggedWords.length && settings.overviewFlaggedIndex >= flaggedWords.length) {
      await onSettings({ ...settings, overviewFlaggedIndex: 0 });
    }
  };

  const openLetter = (letter: string) => {
    if (!letterCounts.get(letter)) return;
    setActiveLetter(letter);
    setLetterIndex(0);
    setMode("letter");
    onMessage(`已打开 ${letter} 目录`);
  };
  const nextLetter = activeLetter
    ? ALPHABET.slice(ALPHABET.indexOf(activeLetter) + 1).find((letter) => (letterCounts.get(letter) ?? 0) > 0)
    : undefined;

  const queueContinuousAdvance = () => {
    if (!current || !settings.overviewContinuousPlay) return;
    if (playbackPausedRef.current) {
      pendingAdvanceRef.current = true;
      return;
    }
    pendingAdvanceRef.current = false;
    continuousTimerRef.current = window.setTimeout(() => {
      continuousTimerRef.current = undefined;
      if (playbackPausedRef.current) {
        pendingAdvanceRef.current = true;
        return;
      }
      const keepFlag = Boolean(records.get(current.id)?.overviewFlagged);
      void markAndContinue(keepFlag);
    }, settings.overviewPauseMs);
  };

  const togglePlaybackPause = () => {
    if (!settings.overviewAutoPlay) {
      onMessage("请先开启自动朗读");
      return;
    }
    const nextPaused = !playbackPausedRef.current;
    playbackPausedRef.current = nextPaused;
    setPlaybackPaused(nextPaused);
    const synthesis = "speechSynthesis" in window ? window.speechSynthesis : undefined;
    if (nextPaused) {
      if (continuousTimerRef.current !== undefined) {
        window.clearTimeout(continuousTimerRef.current);
        continuousTimerRef.current = undefined;
        pendingAdvanceRef.current = true;
      }
      synthesis?.pause();
      onMessage("播放已暂停");
      return;
    }
    synthesis?.resume();
    if (pendingAdvanceRef.current) queueContinuousAdvance();
    else if (!synthesis?.speaking) setPlaybackCycle((value) => value + 1);
    onMessage("继续播放");
  };

  useEffect(() => {
    if (!current || !settings.overviewAutoPlay || playbackPausedRef.current) return;
    let active = true;
    play(current, settings.overviewAccent, () => {
      if (!active) return;
      queueContinuousAdvance();
    });
    return () => {
      active = false;
      if (continuousTimerRef.current !== undefined) window.clearTimeout(continuousTimerRef.current);
      continuousTimerRef.current = undefined;
      pendingAdvanceRef.current = false;
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    };
  }, [current?.id, mode, settings.overviewAutoPlay, settings.overviewContinuousPlay, settings.overviewPauseMs, settings.overviewAccent, playbackCycle]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!current || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (["INPUT", "TEXTAREA", "SELECT", "BUTTON", "A"].includes(target.tagName) || target.isContentEditable)) return;
      const key = event.key.toLowerCase();
      if (key === "p") { event.preventDefault(); void move(-1); }
      else if (key === "n") { event.preventDefault(); void markAndContinue(false); }
      else if (key === "m" || key === "2") { event.preventDefault(); void markAndContinue(true); }
      else if (event.code === "Space") { event.preventDefault(); togglePlaybackPause(); }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [current?.id, currentIndex, mode, reviewWords.length, settings]);

  return (
    <div className="screen-stack overview-screen">
      <section className="compact-header overview-header">
        <div><p className="eyebrow">整体过词</p><h1>{seenCount} / {words.length} 已看</h1></div>
        <span className="overview-flag-count">{flaggedWords.length} 个待再看</span>
      </section>

      <div className="overview-mode-switch" role="group" aria-label="过词范围">
        <button className={mode === "all" ? "active" : ""} onClick={() => switchMode("all")}>全部词 {words.length}</button>
        <button className={mode === "flagged" ? "active" : ""} onClick={() => switchMode("flagged")}>只看标记 {flaggedWords.length}</button>
      </div>

      <section className="alphabet-directory">
        <div><strong>A–Z 单词目录</strong><span>点击首字母，从该目录的第一个词开始</span></div>
        <div>{ALPHABET.map((letter) => { const count = letterCounts.get(letter) ?? 0; return <button key={letter} className={mode === "letter" && activeLetter === letter ? "active" : ""} disabled={!count} onClick={() => openLetter(letter)} aria-label={`${letter} 目录，${count} 个单词`}><strong>{letter}</strong><small>{count}</small></button>; })}</div>
      </section>

      {reviewWords.length > 0 && <div className="progress-line"><span style={{ width: `${listFinished ? 100 : ((currentIndex + 1) / reviewWords.length) * 100}%` }} /></div>}

      {listFinished ? (
        <section className="overview-complete">
          <span>✓</span>
          <p className="eyebrow">{mode === "letter" ? `${activeLetter} 目录完成` : "一轮完成"}</p>
          <h2>{mode === "letter" ? `你已经看完 ${activeLetter} 目录的 ${reviewWords.length} 个单词` : `你已经看完全部 ${words.length} 个单词`}</h2>
          <p>{mode === "letter" ? `目前总共已看 ${seenCount} / ${words.length}，可继续下一个字母目录。` : `其中 ${flaggedWords.length} 个标记为待再看。现在可以先复习标记词，或者进入筛词测验学习效果。`}</p>
          {mode === "letter" ? <div className="two-actions"><button className="secondary-button" onClick={() => switchMode("all")}>查看全部词</button>{nextLetter ? <button className="primary-button" onClick={() => openLetter(nextLetter)}>进入 {nextLetter} 目录</button> : <button className="primary-button" onClick={() => onTab("screen")}>开始筛词测验</button>}</div> : <div className="two-actions"><button className="secondary-button" onClick={() => switchMode("flagged")} disabled={!flaggedWords.length}>复习标记词</button><button className="primary-button" onClick={() => onTab("screen")}>开始筛词测验</button></div>}
          <button className="text-button" onClick={() => mode === "letter" ? setLetterIndex(0) : onSettings({ ...settings, overviewIndex: 0 })}>{mode === "letter" ? `重新浏览 ${activeLetter} 目录` : "从头再过一遍"}</button>
        </section>
      ) : current ? (
        <>
          <section className={`overview-card ${records.get(current.id)?.overviewFlagged ? "is-flagged" : ""}`}>
            {records.get(current.id)?.overviewFlagged && <span className="overview-marked-pill">已标记待再看</span>}
            <button className="overview-word-button" onClick={() => play()} aria-label={`朗读 ${current.headword}`}>
              <span className="overview-play-icon">▶</span>
              <strong>{current.headword}</strong>
            </button>
            <div className="overview-word-meta">{safePhonetic(current.rawPhonetic) && <span>[{safePhonetic(current.rawPhonetic)}]</span>}<span>{current.partOfSpeech || "词性待复核"}</span></div>
            <p className="overview-meaning">{current.meanings.join("；") || "中文释义待人工复核"}</p>
            <p className="overview-position">{mode === "letter" ? `${activeLetter} 目录 · ` : ""}第 {currentIndex + 1} / {reviewWords.length} 个 · 点击单词可再次朗读</p>
          </section>

          <section className="overview-controls">
            <label><input type="checkbox" checked={settings.overviewAutoPlay} onChange={(event) => onSettings({ ...settings, overviewAutoPlay: event.target.checked, overviewContinuousPlay: event.target.checked ? settings.overviewContinuousPlay : false })} />自动朗读每个单词</label>
            <label><input type="checkbox" checked={settings.overviewContinuousPlay} onChange={(event) => onSettings({ ...settings, overviewAutoPlay: event.target.checked ? true : settings.overviewAutoPlay, overviewContinuousPlay: event.target.checked })} />连续播放，读完自动下一个</label>
            {settings.overviewContinuousPlay && <label>停留<select value={settings.overviewPauseMs} onChange={(event) => onSettings({ ...settings, overviewPauseMs: Number(event.target.value) as 500 | 1500 | 3000 })}><option value="500">0.5 秒</option><option value="1500">1.5 秒</option><option value="3000">3 秒</option></select></label>}
            <label>发音<select value={settings.overviewAccent} onChange={(event) => { const accent = event.target.value as Accent; onSettings({ ...settings, overviewAccent: accent }); play(current, accent); }}><option value="uk">英音</option><option value="us">美音</option></select></label>
            <div className="overview-control-buttons"><button className="control-with-shortcut" onClick={togglePlaybackPause} disabled={!settings.overviewAutoPlay}><kbd>Space</kbd><span>{playbackPaused ? "继续播放" : "暂停播放"}</span></button><button onClick={() => play()} disabled={playbackPaused}>再读一次</button></div>
          </section>

          <div className="overview-actions">
            <button className="secondary-button" onClick={() => move(-1)} disabled={mode !== "flagged" && currentIndex === 0}><kbd>P</kbd><span>上一个</span></button>
            <button className="overview-flag-button" onClick={() => markAndContinue(true)}><kbd>M / 2</kbd><span>{mode === "flagged" ? "还是不懂，下一个" : "不懂，标记后继续"}</span></button>
            <button className="primary-button" onClick={() => markAndContinue(false)}><kbd>N</kbd><span>{mode === "flagged" ? "现在懂了，移出标记" : "看过了，下一个"}</span></button>
          </div>
        </>
      ) : (
        <section className="overview-empty"><span>✓</span><h2>目前没有标记词</h2><p>回到“全部词”，遇到不懂的词点击“标记后继续”，它就会出现在这里。</p><button className="primary-button" onClick={() => switchMode("all")}>查看全部词</button></section>
      )}
    </div>
  );
}

function ScreeningScreen({ words, records, settings, onSettings, onUpdate, onUpdateMany, onOpenWord, onAudit, onTab }: {
  words: WordEntry[]; records: Map<string, LearningRecord>; settings: AppSettings;
  onSettings: (settings: AppSettings) => Promise<void>; onUpdate: (record: LearningRecord) => Promise<void>;
  onUpdateMany: (records: LearningRecord[]) => Promise<void>; onOpenWord: (word: WordEntry) => void; onAudit: (word: WordEntry) => void;
  onTab: (tab: Tab) => void;
}) {
  const pageCount = Math.max(1, Math.ceil(words.length / settings.pageSize));
  const page = Math.min(settings.screeningPage, pageCount - 1);
  const pageWords = paginateWords(words, page, settings.pageSize);
  const screened = [...records.values()].filter((record) => record.status).length;
  const overviewSeen = words.filter((word) => records.get(word.id)?.overviewSeenAt).length;
  const unmarked = pageWords.filter((word) => !records.get(word.id)?.status);

  const go = async (nextPage: number) => onSettings({ ...settings, screeningPage: Math.max(0, Math.min(nextPage, pageCount - 1)) });
  const saveNext = async () => {
    if (unmarked.length && !window.confirm(`本页未标记的 ${unmarked.length} 个单词将归为“已认识”。是否保存？`)) return;
    const result = completeScreeningPage(pageWords, records);
    await onUpdateMany(result.records);
    const auditId = selectKnownAudit(result.newlyKnown);
    if (auditId) {
      const word = words.find((item) => item.id === auditId);
      if (word) onAudit(word);
    }
    await go(page + 1);
  };

  return (
    <div className="screen-stack">
      <section className="compact-header"><div><p className="eyebrow">快速筛词</p><h1>第 {page + 1} / {pageCount} 页</h1></div><label>每页<select value={settings.pageSize} onChange={(event) => onSettings({ ...settings, pageSize: Number(event.target.value) as 10 | 12 | 15, screeningPage: 0 })}><option value="10">10 词</option><option value="12">12 词</option><option value="15">15 词</option></select></label></section>
      {overviewSeen < words.length && <section className="workflow-note"><div><strong>建议先完成整体过词</strong><span>目前已看 {overviewSeen} / {words.length}；筛词用于之后测验复习效果。</span></div><button onClick={() => onTab("overview")}>返回整体过词</button></section>}
      <div className="progress-line"><span style={{ width: `${words.length ? (screened / words.length) * 100 : 0}%` }} /></div>
      <p className="helper-text">这是过词后的效果测验。点击单词查看释义；查看后，未分类词会自动标为“模糊”。</p>
      <div className="word-grid">
        {pageWords.map((word) => <ScreenWordCard key={word.id} word={word} record={records.get(word.id)} onStatus={(status) => onUpdate(markStatus(records.get(word.id), word.id, status))} onOpen={() => onOpenWord(word)} />)}
      </div>
      <div className="sticky-actions"><button className="secondary-button" disabled={page === 0} onClick={() => go(page - 1)}>上一页</button><button className="primary-button" onClick={saveNext}>{page === pageCount - 1 ? "保存本页" : "保存并进入下一页"}</button></div>
    </div>
  );
}

function ScreenWordCard({ word, record, onStatus, onOpen }: { word: WordEntry; record?: LearningRecord; onStatus: (status: LearningStatus) => void; onOpen: () => void }) {
  return (
    <article className={`word-card status-${record?.status ?? "none"}`}>
      <button className="word-open" onClick={onOpen} aria-label={`查看 ${word.headword} 详情`}><div className="word-card-title"><div><strong>{word.headword}</strong><span>{word.partOfSpeech || "待复核"}</span></div>{record?.status && <span className="status-dot">{statusLabel(record.status)}</span>}</div></button>
      <StatusButtons value={record?.status} onChange={onStatus} compact />
    </article>
  );
}

function StatusButtons({ value, onChange, compact = false }: { value?: LearningStatus; onChange: (status: LearningStatus) => void; compact?: boolean }) {
  const click = (event: MouseEvent<HTMLButtonElement>, status: LearningStatus) => { event.stopPropagation(); onChange(status); };
  return <div className={`status-buttons ${compact ? "compact" : ""}`}>{STATUS_OPTIONS.map((option) => <button key={option.id} className={value === option.id ? `selected ${option.id}` : ""} onClick={(event) => click(event, option.id)}>{compact ? option.short : option.label}</button>)}</div>;
}

function WordDrawer({ word, record, onClose, onStatus, onMessage, onDelete }: { word: WordEntry; record?: LearningRecord; onClose: () => void; onStatus: (status: LearningStatus) => void; onMessage: (value: string) => void; onDelete?: () => void }) {
  const phonetic = safePhonetic(word.rawPhonetic);
  const play = (accent: Accent, rate: number) => { const error = speak(word.headword, accent, rate); onMessage(error ?? `${accent === "uk" ? "英音" : "美音"}播放中`); };
  return <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><aside className="drawer" role="dialog" aria-modal="true" aria-label={`${word.headword} 详情`}><div className="drawer-handle" /><button className="close-button" onClick={onClose} aria-label="关闭">×</button><p className="eyebrow">单词详情</p><h2>{word.headword}</h2><div className="word-meta">{phonetic && <span>[{phonetic}]</span>}<span>{word.partOfSpeech || "词性待复核"}</span>{word.isCustom && <span className="custom-word-flag">自定义词</span>}{word.needsReview && <span className="review-flag">待人工复核</span>}</div><div className="meaning-box">{word.meanings.length ? word.meanings.join("；") : "中文释义待人工复核"}</div><div className="speech-grid"><button onClick={() => play("uk", 1)}>英音 · 正常</button><button onClick={() => play("uk", 0.72)}>英音 · 慢速</button><button onClick={() => play("us", 1)}>美音 · 正常</button><button onClick={() => play("us", 0.72)}>美音 · 慢速</button></div><RelationList title="派生词" items={word.derivedWords} /><RelationList title="同义词" items={word.synonyms} /><RelationList title="反义词" items={word.antonyms} /><RelationList title="形近词" items={word.similarWords} /><div className="drawer-status"><span>当前状态：{statusLabel(record?.status)}</span><StatusButtons value={record?.status} onChange={onStatus} /></div>{onDelete && <button className="danger-button custom-delete-button" onClick={onDelete}>删除这个自定义词</button>}</aside></div>;
}

function RelationList({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return <div className="relation-row"><strong>{title}</strong><div>{items.map((item) => <span key={item}>{item}</span>)}</div></div>;
}

function AuditModal({ word, allWords, onClose, onFail, onMessage }: { word: WordEntry; allWords: WordEntry[]; onClose: () => void; onFail: () => void; onMessage: (value: string) => void }) {
  const options = useMemo(() => {
    const others = allWords.filter((item) => item.id !== word.id && item.meanings.length).slice(0, 3).map((item) => item.meanings[0]);
    return [word.meanings[0], ...others].filter(Boolean).sort((a, b) => a.localeCompare(b));
  }, [word, allWords]);
  const answer = (option: string) => {
    if (option === word.meanings[0]) { onMessage("抽查答对了，继续保持“已认识”"); onClose(); }
    else onFail();
  };
  return <div className="overlay center"><section className="audit-modal" role="dialog" aria-modal="true"><span className="pill">熟词抽查 · 听音辨义</span><h2>你听到的是哪个意思？</h2><button className="audio-orb" onClick={() => { const error = speak(word.headword, "uk", 0.85); if (error) onMessage(error); }}>▶ 播放发音</button><div className="audit-options">{options.map((option) => <button key={option} onClick={() => answer(option)}>{option}</button>)}</div><button className="text-button" onClick={onClose}>稍后再答</button></section></div>;
}

function DictionaryScreen({ words, records, settings, onSettings, onOpenWord, onBankFile, onAddWord }: {
  words: WordEntry[]; records: Map<string, LearningRecord>; settings: AppSettings;
  onSettings: (settings: AppSettings) => Promise<void>; onOpenWord: (word: WordEntry) => void;
  onBankFile: (file: File) => void; onAddWord: (headword: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<LearningStatus | "all" | "wrong" | "overview" | "custom">("all");
  const normalizedQuery = query.trim().toLowerCase();
  const hasExactMatch = !normalizedQuery || words.some((word) => word.headword.toLowerCase() === normalizedQuery);
  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const result = words.filter((word) => {
      const record = records.get(word.id);
      const matchesQuery = !normalized || word.headword.toLowerCase().includes(normalized) || word.meanings.some((meaning) => meaning.includes(query.trim()));
      const matchesFilter = filter === "all"
        || (filter === "wrong" ? record?.recentlyWrong : filter === "overview" ? record?.overviewFlagged : filter === "custom" ? word.isCustom : record?.status === filter);
      return matchesQuery && matchesFilter;
    });
    return result.sort(settings.sort === "alphabetical" ? (a, b) => a.headword.localeCompare(b.headword) : (a, b) => a.displayOrder - b.displayOrder);
  }, [words, records, query, filter, settings.sort]);

  return <div className="screen-stack">
    <section className="compact-header dictionary-header">
      <div><p className="eyebrow">我的词库</p><h1>{filtered.length} 个结果</h1></div>
      <div className="dictionary-toolbar">
        <button className="dictionary-add" onClick={() => onAddWord("")}>＋ 添加单词</button>
        <label className="dictionary-import">导入/更换词库<input type="file" accept="application/json,.json" aria-label="导入/更换词库" onChange={(event) => { const file = event.target.files?.[0]; if (file) onBankFile(file); event.target.value = ""; }} /></label>
        <label>排序<select value={settings.sort} onChange={(event) => onSettings({ ...settings, sort: event.target.value as AppSettings["sort"] })}><option value="displayOrder">词表顺序</option><option value="alphabetical">字母顺序</option></select></label>
      </div>
    </section>
    <input className="search-input" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索英文或中文释义" aria-label="搜索词库" />
    {!hasExactMatch && <button className="add-missing-word" onClick={() => onAddWord(query.trim())}><span>没有找到完整单词“{query.trim()}”</span><strong>添加到我的词库 →</strong></button>}
    <div className="filter-chips"><button className={filter === "all" ? "active" : ""} onClick={() => setFilter("all")}>全部</button><button className={filter === "overview" ? "active" : ""} onClick={() => setFilter("overview")}>过词标记</button><button className={filter === "custom" ? "active" : ""} onClick={() => setFilter("custom")}>自定义</button>{STATUS_OPTIONS.map((option) => <button key={option.id} className={filter === option.id ? "active" : ""} onClick={() => setFilter(option.id)}>{option.short}</button>)}<button className={filter === "wrong" ? "active" : ""} onClick={() => setFilter("wrong")}>近期错词</button></div>
    <div className="dictionary-list">{filtered.slice(0, 250).map((word) => { const record = records.get(word.id); return <button key={word.id} onClick={() => onOpenWord(word)}><div><strong>{word.headword}</strong><span>{word.partOfSpeech}{word.isCustom ? `${word.partOfSpeech ? " · " : ""}自定义` : ""}</span></div><p>{word.meanings.join("；") || "释义待复核"}</p><small>{record?.overviewFlagged ? `待再看${record.status ? ` · ${statusLabel(record.status)}` : ""}` : statusLabel(record?.status)}</small></button>; })}</div>
    {filtered.length > 250 && <p className="helper-text">结果较多，当前显示前 250 个；输入关键词可继续缩小范围。</p>}
  </div>;
}

function CustomWordModal({ initialHeadword, onClose, onSave }: { initialHeadword: string; onClose: () => void; onSave: (draft: CustomWordDraft) => Promise<void> }) {
  const [headword, setHeadword] = useState(initialHeadword.toLowerCase());
  const [meaningText, setMeaningText] = useState("");
  const [partOfSpeech, setPartOfSpeech] = useState("");
  const [rawPhonetic, setRawPhonetic] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [lookupState, setLookupState] = useState<{ kind: "idle" | "waiting" | "loading" | "success" | "error"; message: string }>({ kind: "idle", message: "输入英文后会自动查询" });
  const lookupRequest = useRef(0);
  const lookupTimer = useRef<number | undefined>(undefined);

  const performLookup = async (value: string) => {
    if (lookupTimer.current) window.clearTimeout(lookupTimer.current);
    const normalized = value.trim().toLowerCase();
    if (!normalized || !/^[a-z][a-z' -]*$/i.test(normalized)) return;
    const request = ++lookupRequest.current;
    setLookupState({ kind: "loading", message: `正在查询 ${normalized} 的词典信息…` });
    try {
      const result = await lookupWord(normalized);
      if (request !== lookupRequest.current) return;
      setMeaningText(result.meanings.join("；"));
      setPartOfSpeech(result.partOfSpeech);
      setRawPhonetic(result.phonetic);
      setError("");
      setLookupState({ kind: "success", message: "已自动填入，请核对或修改后再保存" });
    } catch (lookupError) {
      if (request !== lookupRequest.current) return;
      setLookupState({ kind: "error", message: lookupError instanceof Error ? lookupError.message : "查询失败，可以重试或手动填写" });
    }
  };

  useEffect(() => {
    const normalized = headword.trim().toLowerCase();
    lookupRequest.current += 1;
    if (lookupTimer.current) window.clearTimeout(lookupTimer.current);
    if (!normalized) {
      setLookupState({ kind: "idle", message: "输入英文后会自动查询" });
      return;
    }
    if (!/^[a-z][a-z' -]*$/i.test(normalized)) {
      setLookupState({ kind: "error", message: "请先输入有效的英文单词" });
      return;
    }
    setLookupState({ kind: "waiting", message: "停止输入后将自动查询…" });
    lookupTimer.current = window.setTimeout(() => performLookup(normalized), 650);
    return () => {
      if (lookupTimer.current) window.clearTimeout(lookupTimer.current);
      lookupRequest.current += 1;
    };
  }, [headword]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalizedHeadword = headword.trim().toLowerCase();
    const meanings = meaningText.split(/[；;，,\n]+/).map((value) => value.trim()).filter(Boolean);
    if (!normalizedHeadword) return setError("请填写英文单词");
    if (!/^[a-z][a-z' -]*$/i.test(normalizedHeadword)) return setError("英文单词只可包含字母、空格、连字符或撇号");
    if (!meanings.length) return setError("请填写至少一个中文释义");
    setSaving(true);
    setError("");
    try {
      await onSave({ headword: normalizedHeadword, meanings, partOfSpeech, rawPhonetic });
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "添加失败，请重试");
      setSaving(false);
    }
  };

  return <div className="overlay center" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <section className="custom-word-modal" role="dialog" aria-modal="true" aria-label="添加自己的单词">
      <button className="close-button" onClick={onClose} aria-label="关闭">×</button>
      <p className="eyebrow">我的雅思词</p>
      <h2>添加自己的单词</h2>
      <p className="helper-text">输入英文后自动查询中文释义、词性和音标，核对后即可添加。</p>
      <form onSubmit={submit}>
        <div className="dictionary-query-field"><label>英文单词 <span>必填</span><div><input autoFocus value={headword} onChange={(event) => setHeadword(event.target.value)} placeholder="例如 cue" aria-label="英文单词" /><button type="button" onClick={() => performLookup(headword)} disabled={lookupState.kind === "loading" || !headword.trim()}>{lookupState.kind === "loading" ? "查询中…" : "自动查询"}</button></div></label><p className={`dictionary-lookup-status ${lookupState.kind}`} role="status">{lookupState.kind === "success" ? "✓ " : lookupState.kind === "error" ? "! " : ""}{lookupState.message}</p></div>
        <label>中文释义 <span>自动填入，可修改</span><textarea value={meaningText} onChange={(event) => setMeaningText(event.target.value)} placeholder="多个释义可用分号分隔，例如：提示；暗示" aria-label="中文释义" rows={3} /></label>
        <div className="custom-word-row"><label>词性 <span>自动填入，可修改</span><input value={partOfSpeech} onChange={(event) => setPartOfSpeech(event.target.value)} placeholder="例如 n. / v." aria-label="词性" /></label><label>音标 <span>自动填入，可修改</span><input value={rawPhonetic} onChange={(event) => setRawPhonetic(event.target.value)} placeholder="例如 kjuː" aria-label="音标" /></label></div>
        {error && <p className="inline-error" role="alert">{error}</p>}
        <p className="custom-word-privacy">查询时只会把当前单词发送给 Wiktionary 和在线翻译服务，不会发送你的词库或学习记录。保存后仍只存于当前设备。</p>
        <div className="custom-word-actions"><button type="button" className="secondary-button" onClick={onClose}>取消</button><button type="submit" className="primary-button" disabled={saving}>{saving ? "正在添加…" : "添加到词库"}</button></div>
      </form>
    </section>
  </div>;
}

function ListeningScreen({ words, records, articles, onOpenWord, onUpdate, onMessage, onArticles }: {
  words: WordEntry[]; records: Map<string, LearningRecord>; articles: ReadingArticle[];
  onOpenWord: (word: WordEntry) => void; onUpdate: (record: LearningRecord) => Promise<void>;
  onMessage: (value: string) => void; onArticles: (articles: ReadingArticle[]) => void;
}) {
  const suggested = useMemo(() => words.filter((word) => {
    const record = records.get(word.id);
    return ["unknown", "fuzzy", "listening"].includes(record?.status ?? "") || (record ? dueNow(record) : false);
  }).slice(0, 6), [words, records]);
  const [targetIds, setTargetIds] = useState<string[]>([]);
  const [addQuery, setAddQuery] = useState("");
  const [paste, setPaste] = useState("");
  const [simpleMode, setSimpleMode] = useState(false);
  const [activeArticle, setActiveArticle] = useState<ReadingArticle | undefined>(articles[0]);
  const [showTranslations, setShowTranslations] = useState<Set<number>>(new Set());

  useEffect(() => {
    if (!targetIds.length && suggested.length) setTargetIds(suggested.map((word) => word.id));
  }, [suggested, targetIds.length]);

  const targets = targetIds.map((id) => words.find((word) => word.id === id)).filter((word): word is WordEntry => Boolean(word));
  const addResults = addQuery.trim() ? words.filter((word) => word.headword.toLowerCase().includes(addQuery.toLowerCase()) && !targetIds.includes(word.id)).slice(0, 6) : [];
  const copyPrompt = async () => {
    if (targets.length < 1) return onMessage("请先选择至少 1 个目标词");
    const prompt = buildReadingPrompt(targets);
    try { await navigator.clipboard.writeText(prompt); onMessage("生成提示词已复制，可粘贴给 ChatGPT"); }
    catch { setPaste(prompt); onMessage("浏览器未允许复制，提示词已放入下方文本框"); }
  };
  const importArticle = async () => {
    try {
      const article = parseArticleResult(paste, targets.map((word) => word.headword), simpleMode);
      await saveArticle(article);
      onArticles([article, ...articles.filter((item) => item.id !== article.id)]);
      setActiveArticle(article);
      setPaste("");
      onMessage("短文导入成功，已保存在当前设备");
    } catch (error) { onMessage(error instanceof Error ? error.message : "短文导入失败，原文章未改变"); }
  };

  const removeArticle = async (article: ReadingArticle) => {
    if (!window.confirm(`准备删除《${article.title}》，是否继续？`)) return;
    if (!window.confirm("再次确认删除这篇本地短文？")) return;
    await deleteArticle(article.id);
    const next = articles.filter((item) => item.id !== article.id);
    onArticles(next);
    if (activeArticle?.id === article.id) setActiveArticle(next[0]);
    onMessage("短文已删除");
  };

  return <div className="screen-stack"><section className="compact-header"><div><p className="eyebrow">听读练习</p><h1>用薄弱词读一篇短文</h1></div></section><section className="panel"><div className="section-heading"><div><h2>今日目标词</h2><p>建议选择 5-8 个，可手动增删。</p></div><span className="count-badge">{targets.length}</span></div><div className="target-chips">{targets.map((word) => <button key={word.id} onClick={() => setTargetIds((ids) => ids.filter((id) => id !== word.id))}>{word.headword}<span>×</span></button>)}</div><div className="word-adder"><input value={addQuery} onChange={(event) => setAddQuery(event.target.value)} placeholder="添加目标词" />{addResults.length > 0 && <div>{addResults.map((word) => <button key={word.id} onClick={() => { setTargetIds((ids) => [...ids, word.id].slice(0, 8)); setAddQuery(""); }}>{word.headword}</button>)}</div>}</div><button className="primary-button full" onClick={copyPrompt}>复制生成提示词</button><ol className="steps"><li>复制提示词并发给 ChatGPT</li><li>复制返回的 JSON</li><li>粘贴到下面并导入</li></ol><label className="mode-switch"><input type="checkbox" checked={simpleMode} onChange={(event) => setSimpleMode(event.target.checked)} />只粘贴英文短文（简单模式）</label><textarea className="paste-area" rows={7} value={paste} onChange={(event) => setPaste(event.target.value)} placeholder={simpleMode ? "在这里粘贴英文短文…" : "在这里粘贴 ChatGPT 返回的 JSON…"} /><button className="secondary-button full" onClick={importArticle}>导入短文</button></section>{activeArticle && <ArticleReader article={activeArticle} words={words} records={records} showTranslations={showTranslations} onToggleTranslation={(index) => setShowTranslations((current) => { const next = new Set(current); next.has(index) ? next.delete(index) : next.add(index); return next; })} onOpenWord={onOpenWord} onUpdate={onUpdate} onMessage={onMessage} />}{articles.length > 0 && <section className="panel"><h2>历史短文</h2><div className="history-list">{articles.map((article) => <div key={article.id}><button onClick={() => setActiveArticle(article)}><strong>{article.title}</strong><span>{new Date(article.createdAt).toLocaleDateString("zh-CN")} · {article.targetWords.length} 个目标词</span></button><button className="delete-button" onClick={() => removeArticle(article)} aria-label={`删除 ${article.title}`}>删除</button></div>)}</div></section>}</div>;
}

function ArticleReader({ article, words, records, showTranslations, onToggleTranslation, onOpenWord, onUpdate, onMessage }: {
  article: ReadingArticle; words: WordEntry[]; records: Map<string, LearningRecord>; showTranslations: Set<number>;
  onToggleTranslation: (index: number) => void; onOpenWord: (word: WordEntry) => void;
  onUpdate: (record: LearningRecord) => Promise<void>; onMessage: (value: string) => void;
}) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const highlighted = splitHighlightedText(article.body, article.targetWords);
  const checkAnswer = async (questionId: string, option: string) => {
    const question = article.questions.find((item) => item.id === questionId);
    if (!question) return;
    setAnswers((current) => ({ ...current, [questionId]: option }));
    const word = question.targetWord ? words.find((item) => item.headword.toLowerCase() === question.targetWord?.toLowerCase()) : undefined;
    if (word) {
      const feedback: ReviewFeedback = option === question.answer ? "slow" : "forgot";
      await onUpdate(scheduleReview(records.get(word.id), word.id, feedback, "context"));
    }
  };
  const play = (text: string, rate = 0.92) => { const error = speak(text, "uk", rate); onMessage(error ?? "正在朗读"); };
  return <section className="article-reader"><p className="eyebrow">已导入短文</p><h2>{article.title}</h2><div className="reader-controls"><button onClick={() => play(article.body)}>▶ 全文正常</button><button onClick={() => play(article.body, 0.72)}>▶ 全文慢速</button></div><div className="article-body">{highlighted.map((part, index) => part.target ? <button key={`${part.text}-${index}`} className="highlight-word" onClick={() => { const word = words.find((item) => item.headword.toLowerCase() === part.target?.toLowerCase()); if (word) onOpenWord(word); }}>{part.text}</button> : <span key={index}>{part.text}</span>)}</div>{article.translations.length > 0 && <div className="sentence-list">{article.translations.map((row, index) => <div key={`${row.english}-${index}`}><div><p>{row.english}</p><button onClick={() => play(row.english, 0.8)}>朗读</button><button onClick={() => onToggleTranslation(index)}>{showTranslations.has(index) ? "隐藏翻译" : "查看翻译"}</button></div>{showTranslations.has(index) && <p className="translation">{row.chinese}</p>}</div>)}</div>}{article.questions.length > 0 && <div className="quiz"><h3>短文检测</h3>{article.questions.map((question, index) => <div className="quiz-item" key={question.id}><strong>{index + 1}. {question.prompt}</strong><div>{question.options?.map((option) => <button key={option} className={answers[question.id] === option ? (option === question.answer ? "correct" : "wrong") : ""} onClick={() => checkAnswer(question.id, option)}>{option}</button>)}</div>{answers[question.id] && <small>{answers[question.id] === question.answer ? "回答正确" : `正确答案：${question.answer}，相关词已加入近期复习`}</small>}</div>)}</div>}</section>;
}

function ProgressScreen({ bank, records, articles, settings, driveConnected, syncing, lastSyncedAt, onConnectDrive, onSyncNow, onDisconnectDrive, onBankFile, onRestore, onReset, onMessage }: {
  bank: WordBank; records: Map<string, LearningRecord>; articles: ReadingArticle[]; settings: AppSettings;
  driveConnected: boolean; syncing: boolean; lastSyncedAt?: string; onConnectDrive: () => void; onSyncNow: () => void; onDisconnectDrive: () => void;
  onBankFile: (file: File) => void; onRestore: (file: File) => void; onReset: () => void; onMessage: (value: string) => void;
}) {
  return <>
    <DriveSyncPanel
      connected={driveConnected}
      syncing={syncing}
      lastSyncedAt={lastSyncedAt}
      onConnect={onConnectDrive}
      onSync={onSyncNow}
      onDisconnect={onDisconnectDrive}
    />
    <ProgressContent bank={bank} records={records} articles={articles} settings={settings} onBankFile={onBankFile} onRestore={onRestore} onReset={onReset} onMessage={onMessage} />
  </>;
}

function DriveSyncPanel({ connected, syncing, lastSyncedAt, onConnect, onSync, onDisconnect }: {
  connected: boolean; syncing: boolean; lastSyncedAt?: string; onConnect: () => void; onSync: () => void; onDisconnect: () => void;
}) {
  const lastSyncLabel = lastSyncedAt ? new Date(lastSyncedAt).toLocaleString("zh-CN", { hour12: false }) : "尚未同步";
  return <section className="drive-sync-panel">
    <div>
      <p className="eyebrow">跨设备同步</p>
      <h2>Google Drive 同步</h2>
      <p>{connected ? "已连接：本次使用会在保存学习记录后自动同步。" : "连接同一个 Google 账号，即可在 Windows 与 Mac 合并词库、自己添加的单词和学习记录。"}</p>
      <small>上次同步：{lastSyncLabel}</small>
    </div>
    <div className="drive-sync-actions">
      {!connected ? <button className="primary-button" onClick={onConnect} disabled={syncing}>{syncing ? "正在连接…" : "连接 Google Drive"}</button> : <>
        <button className="primary-button" onClick={onSync} disabled={syncing}>{syncing ? "正在同步…" : "立即同步"}</button>
        <button className="text-button" onClick={onDisconnect} disabled={syncing}>断开本次连接</button>
      </>}
    </div>
    <p className="drive-sync-privacy">同步文件存放在 Google Drive 的应用专属隐藏区域；本应用只能访问自己的同步文件，无法查看你的其他云端文件。</p>
  </section>;
}

function ProgressContent({ bank, records, articles, settings, onBankFile, onRestore, onReset, onMessage }: {
  bank: WordBank; records: Map<string, LearningRecord>; articles: ReadingArticle[]; settings: AppSettings;
  onBankFile: (file: File) => void; onRestore: (file: File) => void; onReset: () => void; onMessage: (value: string) => void;
}) {
  const values = [...records.values()];
  const screened = values.filter((record) => record.status);
  const overviewSeen = bank.words.filter((word) => records.get(word.id)?.overviewSeenAt).length;
  const overviewFlagged = bank.words.filter((word) => records.get(word.id)?.overviewFlagged).length;
  const count = (status: LearningStatus) => screened.filter((record) => record.status === status).length;
  const mastered = values.filter((record) => record.mastered).length;
  const sevenDaysAgo = Date.now() - 7 * 86400000;
  const recentEvents = values.flatMap((record) => record.reviewHistory ?? []).filter((event) => new Date(event.at).getTime() >= sevenDaysAgo);
  const listeningEvents = recentEvents.filter((event) => event.mode === "listening");
  const rate = (events: typeof recentEvents) => events.length ? Math.round(events.filter((event) => event.correct).length / events.length * 100) : 0;
  const exportFull = async () => { if (!window.confirm("该文件包含你的私人词库和学习记录，请妥善保存，不要上传到公开仓库。继续导出？")) return; downloadJson(`妙妙雅思-完整备份-${new Date().toISOString().slice(0, 10)}.json`, await makeFullBackup()); onMessage("完整备份已导出"); };
  const exportProgress = async () => { downloadJson(`妙妙雅思-学习进度-${new Date().toISOString().slice(0, 10)}.json`, await makeProgressBackup()); onMessage("学习进度已导出"); };
  const initialKnownRate = screened.length ? Math.round(count("known") / screened.length * 100) : 0;

  return <div className="screen-stack"><section className="compact-header"><div><p className="eyebrow">学习进度</p><h1>{screened.length} / {bank.wordCount} 已筛</h1></div><span className="big-rate">{Math.round(screened.length / bank.wordCount * 100)}%</span></section><div className="stats-grid"><Stat label="已整体过词" value={`${overviewSeen}/${bank.wordCount}`} /><Stat label="过词标记" value={overviewFlagged} /><Stat label="初始认识率" value={`${initialKnownRate}%`} /><Stat label="模糊" value={count("fuzzy")} /><Stat label="不认识" value={count("unknown")} /><Stat label="听不出" value={count("listening")} /><Stat label="已掌握" value={mastered} /><Stat label="历史短文" value={articles.length} /><Stat label="近 7 天复习正确率" value={`${rate(recentEvents)}%`} /><Stat label="近 7 天听音正确率" value={`${rate(listeningEvents)}%`} /></div><section className="panel"><h2>数据与备份</h2><p className="helper-text">手机和电脑不会自动同步。可以用备份文件手动迁移；清除浏览器数据前请先导出。</p><div className="data-actions"><button onClick={exportFull}>导出完整备份</button><button onClick={exportProgress}>仅导出学习进度</button><label>从备份恢复<input type="file" accept="application/json,.json" onChange={(event) => event.target.files?.[0] && onRestore(event.target.files[0])} /></label><label>重新导入词库<input type="file" accept="application/json,.json" onChange={(event) => event.target.files?.[0] && onBankFile(event.target.files[0])} /></label></div><button className="danger-button" onClick={onReset}>重置当前浏览器数据</button></section><section className="privacy-note"><strong>隐私提醒</strong><p>私人词库、学习记录和短文都保存在当前设备的 IndexedDB 中，不会由本应用上传。备份 JSON 可能含私人词库，不要放进公开仓库。</p><p>整体过词和筛词位置都会自动保存；当前筛词每页 {settings.pageSize} 词。</p></section></div>;
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return <div><strong>{value}</strong><span>{label}</span></div>;
}

export default App;
