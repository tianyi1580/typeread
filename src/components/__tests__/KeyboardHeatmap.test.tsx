import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AnalyticsView } from "../AnalyticsView";
import { demoAnalytics, demoSettings } from "../../lib/demo";

afterEach(cleanup);

it("weights attempts across letter case and keeps shifted punctuation independent", () => {
  render(<AnalyticsView settings={demoSettings} analytics={{
    ...demoAnalytics,
    keyAccuracies: [
      { key: "a", correct: 90, total: 95 },
      { key: "A", correct: 2, total: 5 },
      { key: "1", correct: 0, total: 4 },
    ],
    aggregateConfusions: [{ expected: "1", typed: "2", count: 4 }],
  }} />);
  const button = (name: string) => screen.getByRole("button", { name });
  fireEvent.click(button("Keyboard Heatmap"));
  fireEvent.click(button("a, 92.0% accuracy"));
  expect(screen.getByText("92 correct / 100 attempts")).toBeTruthy();
  fireEvent.click(button("1, 0.0% accuracy"));
  fireEvent.click(button("Shift"));
  expect(button("!, no data").getAttribute("aria-pressed")).toBe("true");
  expect(button("A, 92.0% accuracy")).toBeTruthy();
  fireEvent.click(button("Drift"));
  expect(button("!, 0 substitutions")).toBeTruthy();
  expect(button("A, 0 substitutions")).toBeTruthy();
  fireEvent.click(button("Shift"));
  expect(button("1, 0 substitutions").getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByText("4×")).toBeTruthy();
  expect(button("2, 4 substitutions")).toBeTruthy();
  fireEvent.click(button("1, 0 substitutions"));
  expect(button("1, 4 substitutions").getAttribute("aria-pressed")).toBe("false");
  expect(button("2, no data")).toBeTruthy();
  fireEvent.click(button("List"));
  expect(screen.getByText("Key accuracy")).toBeTruthy();
  fireEvent.click(button("a 92.0% 100 attempts"));
  expect(screen.getByText("92 correct / 100 attempts")).toBeTruthy();
});
