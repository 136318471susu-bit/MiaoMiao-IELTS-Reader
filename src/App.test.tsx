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

  it("jumps to a user-selected word-bank position", async () => {
    render(<App />);
    const navigation = await screen.findByRole("navigation", { name: "主导航" });
    fireEvent.click(within(navigation).getByRole("button", { name: /过词/ }));
    fireEvent.change(await screen.findByLabelText("开始方式"), { target: { value: "number" } });
    fireEvent.change(screen.getByLabelText("开始序号"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "从这里开始" }));
    expect(await screen.findByRole("button", { name: "朗读 durable" })).toBeInTheDocument();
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
