import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import sample from "../public/sample-word-bank.json";
import App from "./App";
import { resetAllData, saveWordBank } from "./db";
import { validateWordBank } from "./validation";

describe("App word-bank controls", () => {
  beforeEach(async () => {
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
    expect(screen.getByRole("button", { name: /→ \/ Enter \/ 1.*下一个/ })).toBeInTheDocument();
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
});
