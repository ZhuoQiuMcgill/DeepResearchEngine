import { redactSensitive } from "../../src/core/sensitive";

export const historyKey = "ebd-studio-runs-v1";
export const historyChangedKey = "ebd-studio-history-changed";
const storeName = "runs";
type Entry = { id: string; created?: number; pinned?: boolean };

function redact(_key: string, value: unknown) {
  return typeof value === "string" ? redactSensitive(value) : value;
}

function validRuns<T extends Entry>(rows: unknown): T[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .filter(
      (row) =>
        typeof row?.id === "string" &&
        row.id.length > 0 &&
        typeof row.workflow?.question === "string" &&
        Array.isArray(row.events) &&
        row.events.every(
          (event: unknown) => event && typeof event === "object",
        ),
    )
    .sort((a, b) =>
      Number(b.pinned === true) - Number(a.pinned === true) ||
      (b.created ?? 0) - (a.created ?? 0),
    );
}

function legacy<T extends Entry>(raw: string | null, writing = false) {
  if (!raw) return [];
  try {
    const rows = JSON.parse(raw, redact);
    if (Array.isArray(rows)) return validRuns<T>(rows);
  } catch {
    // Keep an unreadable original intact even when the fallback is full.
  }
  if (writing) throw new Error("Could not safely update saved research.");
  return [];
}

async function openHistory() {
  try {
    return await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("ebd-studio-history", 1);
      let imported: string | null = null;
      request.onupgradeneeded = () => {
        // The upgrade and initial import commit atomically. A later deletion
        // cannot be undone by replaying the old list on a subsequent open.
        const store = request.result.createObjectStore(storeName, {
          keyPath: "id",
        });
        try {
          imported = localStorage.getItem(historyKey);
        } catch {
          return;
        }
        const rows = legacy(imported);
        if (!rows.length) imported = null;
        for (const row of rows.reverse()) store.put(row);
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close();
        try {
          if (imported && localStorage.getItem(historyKey) === imported)
            localStorage.removeItem(historyKey);
        } catch {
          // Already committed. Cleanup is optional.
        }
        resolve(db);
      };
    });
  } catch {
    // Private browsing and some embedded webviews disable IndexedDB.
    return null;
  }
}

// Wait for commit, not request success. A quota error can abort the entire
// transaction after the individual request appeared to succeed.
async function transact<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
) {
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(storeName, mode);
      const request = action(transaction.objectStore(storeName));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () =>
        reject(transaction.error ?? new Error("History update failed."));
    });
  } finally {
    db.close();
  }
}

export async function readHistory<T extends Entry>(): Promise<T[]> {
  const db = await openHistory();
  if (!db) return legacy<T>(localStorage.getItem(historyKey));
  return validRuns<T>(
    await transact(db, "readonly", (store) => store.getAll()),
  );
}

async function update(id: string, change: Entry | boolean | null): Promise<void> {
  const db = await openHistory();
  if (db) {
    if (typeof change === "boolean") {
      // Read and update together. A stale tab must never bring back a deleted run.
      await transact(db, "readwrite", (store) => {
        const request = store.get(id);
        request.onsuccess = () => {
          if (request.result) store.put({ ...request.result, pinned: change });
        };
        return request;
      });
    } else if (change) await transact(db, "readwrite", (store) => store.put(change));
    else await transact(db, "readwrite", (store) => store.delete(id));
  } else {
    let rows = legacy(localStorage.getItem(historyKey), true);
    if (typeof change === "boolean") {
      const row = rows.find((entry) => entry.id === id);
      if (row) row.pinned = change;
    } else {
      rows = rows.filter((entry) => entry.id !== id);
      if (change) rows.unshift(change);
    }
    localStorage.setItem(historyKey, JSON.stringify(rows));
  }
  try {
    localStorage.setItem(historyChangedKey, crypto.randomUUID());
  } catch {
    // A failed cross-tab notification must not undo a committed change.
  }
}

export async function saveHistoryRun<T extends Entry>(record: T) {
  await update(record.id, JSON.parse(JSON.stringify(record, redact)));
}

export async function deleteHistoryRun(id: string) {
  await update(id, null);
}

export async function pinHistoryRun(id: string, pinned: boolean) {
  await update(id, pinned);
}
