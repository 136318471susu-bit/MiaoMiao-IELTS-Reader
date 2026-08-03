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
});
