import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  deleteHistoryRun,
  historyChangedKey,
  historyKey,
  pinHistoryRun,
  readHistory,
  saveHistoryRun,
} from "./runHistory";

const run = (created: number, question = "Topic") => ({
  id: String(created),
  created,
  workflow: { question },
  events: [],
});
const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  vi.stubGlobal("indexedDB", undefined);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

it("keeps older records, updates by id and removes only the selected run", async () => {
  storage.set(
    historyKey,
    JSON.stringify([run(1), null, run(2), { id: "bad" }]),
  );
  for (let n = 3; n <= 8; n++) await saveHistoryRun(run(n));
  await saveHistoryRun(run(4, "Updated"));
  expect((await readHistory()).map((r) => r.id)).toEqual([
    "8",
    "7",
    "6",
    "5",
    "4",
    "3",
    "2",
    "1",
  ]);
  const changed = storage.get(historyChangedKey);
  await deleteHistoryRun("2");
  expect(storage.get(historyChangedKey)).not.toEqual(changed);
  const saved = await readHistory<ReturnType<typeof run>>();
  expect(saved.map((r) => r.id)).toEqual(["8", "7", "6", "5", "4", "3", "1"]);
  expect(saved[4].workflow.question).toBe("Updated");
  await pinHistoryRun("1", true);
  await pinHistoryRun("2", true);
  expect((await readHistory()).map((r) => r.id)).toEqual(["1", "8", "7", "6", "5", "4", "3"]);
  await pinHistoryRun("1", false);
  expect((await readHistory()).map((r) => r.id)).toEqual(saved.map((r) => r.id));
});

it("masks both legacy and new values before writing history", async () => {
  const secret = "API_KEY=synthetic_private_value";
  storage.set(historyKey, JSON.stringify([run(1, secret)]));
  expect(JSON.stringify(await readHistory())).not.toContain(
    "synthetic_private",
  );
  await saveHistoryRun(run(2, secret));
  expect(storage.get(historyKey)).not.toContain("synthetic_private");
  expect(storage.get(historyKey)).toContain("[REDACTED]");
});

it("protects unreadable data from being silently overwritten", async () => {
  storage.set(historyKey, "{broken");
  expect(await readHistory()).toEqual([]);
  await expect(saveHistoryRun(run(2))).rejects.toThrow();
  expect(storage.get(historyKey)).toBe("{broken");
});

it("surfaces quota errors without evicting the existing history", async () => {
  await saveHistoryRun(run(1));
  vi.spyOn(localStorage, "setItem").mockImplementation(() => {
    throw new Error("QuotaExceededError");
  });
  await expect(saveHistoryRun(run(2))).rejects.toThrow("QuotaExceededError");
  expect(await readHistory()).toEqual([run(1)]);
});
