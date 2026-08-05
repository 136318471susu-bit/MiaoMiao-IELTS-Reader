import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import sample from "../public/sample-word-bank.json";
import App from "./App";
import { getProgress, getWordBank, resetAllData, saveWordBank } from "./db";
import { lookupWord } from "./dictionary";
import { validateWordBank } from "./validation";

vi.mock("./dictionary", () => ({ lookupWord: vi.fn() }));

describe("App word-bank controls", () => {
  beforeEach(async () => {
    vi.mocked(lookupWord).mockReset();
    await resetAllData();
    await saveWordBank(validateWordBank(sample));
  });

  afterEach(() => cleanup());

  it("offers a visible word-bank import control on the dictionary page", async () => {
    render(<App />);
    const navigation = await screen.findByRole("navigation", { name: "主导航" });
    expect(within(navigation).getByRole("button", { name: /过词/ })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: /词库/ }));
    expect(screen.getByLabelText("导入/更换词库")).toBeInTheDocument();
  });

  it("opens a selected A-Z directory", async () => {
    render(<App />);
    const navigation = await screen.findByRole("navigation", { name: "主导航" });
    fireEvent.click(within(navigation).getByRole("button", { name: /过词/ }));
    fireEvent.click(await screen.findByRole("button", { name: "D 目录，1 个单词" }));
    expect(await screen.findByRole("button", { name: "朗读 durable" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /M \/ 2.*标记/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /P.*上一个/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /N.*下一个/ })).toBeInTheDocument();
  });

  it("marks an unknown word with the keyboard shortcut and advances", async () => {
    render(<App />);
    const navigation = await screen.findByRole("navigation", { name: "主导航" });
    fireEvent.click(within(navigation).getByRole("button", { name: /过词/ }));
    expect(await screen.findByRole("button", { name: "朗读 anchor" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "m" });
    expect(await screen.findByRole("button", { name: "朗读 brisk" })).toBeInTheDocument();
    expect(screen.getByText("1 个待再看")).toBeInTheDocument();
  });

  it("uses P and N for navigation and Space to pause or resume", async () => {
    render(<App />);
    const navigation = await screen.findByRole("navigation", { name: "主导航" });
    fireEvent.click(within(navigation).getByRole("button", { name: /过词/ }));
    expect(await screen.findByRole("button", { name: "朗读 anchor" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "n" });
    expect(await screen.findByRole("button", { name: "朗读 brisk" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "p" });
    expect(await screen.findByRole("button", { name: "朗读 anchor" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: " ", code: "Space" });
    expect(await screen.findByRole("button", { name: /Space.*继续播放/ })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: " ", code: "Space" });
    expect(await screen.findByRole("button", { name: /Space.*暂停播放/ })).toBeInTheDocument();
  });

  it("adds a searched custom word and puts it in the overview list", async () => {
    vi.mocked(lookupWord).mockResolvedValue({
      headword: "cue",
      meanings: ["提示", "暗示"],
      partOfSpeech: "n. / v.",
      phonetic: "kjuː",
    });
    render(<App />);
    const navigation = await screen.findByRole("navigation", { name: "主导航" });
    fireEvent.click(within(navigation).getByRole("button", { name: /词库/ }));
    fireEvent.change(await screen.findByLabelText("搜索词库"), { target: { value: "cue" } });
    fireEvent.click(await screen.findByRole("button", { name: /添加到我的词库/ }));
    expect(await screen.findByRole("dialog", { name: "添加自己的单词" })).toBeInTheDocument();
    expect(screen.getByLabelText("英文单词")).toHaveValue("cue");
    expect(await screen.findByText(/已自动填入，请核对或修改后再保存/)).toBeInTheDocument();
    expect(lookupWord).toHaveBeenCalledWith("cue");
    expect(screen.getByLabelText("中文释义")).toHaveValue("提示；暗示");
    expect(screen.getByLabelText("词性")).toHaveValue("n. / v.");
    expect(screen.getByLabelText("音标")).toHaveValue("kjuː");
    fireEvent.click(screen.getByRole("button", { name: "添加到词库" }));

    expect(await screen.findByRole("button", { name: /cue.*自定义/ })).toBeInTheDocument();
    const bank = await getWordBank();
    const custom = bank?.words.find((word) => word.headword === "cue");
    expect(custom?.isCustom).toBe(true);
    expect(custom?.meanings).toEqual(["提示", "暗示"]);
    const progress = await getProgress();
    const record = progress.find((item) => item.wordId === custom?.id);
    expect(record?.overviewFlagged).toBe(true);
    expect(record?.status).toBeUndefined();
  });
});
