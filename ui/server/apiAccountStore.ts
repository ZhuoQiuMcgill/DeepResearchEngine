import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import type { CanvasApiProviderId } from "../src/backend";

export type SavedApiAccount = {
  id: string;
  provider: CanvasApiProviderId;
  label: string;
  model: string;
  key: string;
};

export type ApiAccountStore = {
  accounts: SavedApiAccount[];
  selected?: string;
};

function isSavedAccount(input: unknown): input is SavedApiAccount {
  if (!input || typeof input !== "object") return false;
  const { id, provider, label, model, key } = input as Partial<SavedApiAccount>;
  return (
    typeof id === "string" &&
    /^[0-9a-f-]{36}$/i.test(id) &&
    (provider === "anthropic" ||
      provider === "openai" ||
      provider === "deepseek") &&
    typeof label === "string" &&
    /^[^\u0000-\u001f\u007f]{1,64}$/.test(label) &&
    typeof model === "string" &&
    /^[\w./:-]{1,120}$/.test(model) &&
    typeof key === "string" &&
    /^[\x21-\x7e]{1,1024}$/.test(key) &&
    model !== key &&
    label !== key
  );
}

export function readApiAccountStore(path?: string): ApiAccountStore {
  if (!path) return { accounts: [] };
  try {
    const data = JSON.parse(
      readFileSync(path, "utf8"),
    ) as Partial<ApiAccountStore>;
    if (
      !Array.isArray(data?.accounts) ||
      !data.accounts.every(isSavedAccount) ||
      new Set(data.accounts.map(({ id }) => id)).size !==
        data.accounts.length ||
      (data.selected !== undefined && typeof data.selected !== "string")
    ) {
      throw new Error("Invalid local API account file.");
    }
    return { accounts: data.accounts, selected: data.selected };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return { accounts: [] };
    throw new Error("Could not read the local API account file.");
  }
}

export function writeApiAccountStore(
  path: string | undefined,
  store: ApiAccountStore,
) {
  if (!path) return;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporaryPath, `${JSON.stringify(store, null, 2)}\n`, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
    renameSync(temporaryPath, path);
  } finally {
    try {
      unlinkSync(temporaryPath);
    } catch {
      // A successful rename already removed the temporary file.
    }
  }
}
