import { afterEach, describe, expect, it } from "vitest";
import { defaultSettings, useAppStore } from "../app-store";
import type { AppSettings } from "../../types";

afterEach(() => useAppStore.getState().setSettings(defaultSettings));

describe("font settings", () => {
  it.each([
    { font: "atkinson-mono", readFont: "open-dyslexic" },
    { font: "open-dyslexic-mono", readFont: "open-dyslexic" },
    { font: "geist-mono", readFont: "atkinson" },
    { font: "jetbrains-mono", readFont: "georgia" },
  ] as const)("keeps the saved font choices %j", (fonts) => {
    useAppStore.getState().setSettings({ ...defaultSettings, ...fonts });
    expect(useAppStore.getState().settings).toMatchObject(fonts);
  });

  it("uses the existing defaults for missing or unknown font choices", () => {
    const staleSettings = { ...defaultSettings, font: "missing" } as unknown as Partial<AppSettings>;
    delete staleSettings.readFont;
    useAppStore.getState().setSettings(staleSettings as AppSettings);
    expect(useAppStore.getState().settings).toMatchObject({
      font: "jetbrains-mono",
      readFont: "inter",
    });
  });

  it("normalizes E-Paper as an available theme without replacing saved fonts", () => {
    const preferences = { theme: "e-paper", font: "open-dyslexic-mono", readFont: "atkinson" } as const;
    useAppStore.getState().setSettings({ ...defaultSettings, ...preferences });
    expect(useAppStore.getState().settings).toMatchObject(preferences);
  });
});
