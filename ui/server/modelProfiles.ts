import { randomUUID } from "node:crypto";
import type { CanvasApiProviderId } from "../src/backend";
import {
  readApiAccountStore,
  writeApiAccountStore,
  type ApiAccountStore,
  type SavedApiAccount,
} from "./apiAccountStore";

export type ModelProfileId = "local" | "api";

export type ModelProfile = {
  id: ModelProfileId;
  server?: string;
  base: string;
  model: string;
  key: string | undefined;
  engine?: string;
  thinkingOff?: boolean;
  minimumContext?: number;
  provider?: CanvasApiProviderId;
  configId?: string;
};

type NamedApiProfile = ModelProfile & {
  id: "api";
  provider: CanvasApiProviderId;
  configId: string;
  key: string;
};

const providers = {
  anthropic: {
    label: "Anthropic",
    defaultModel: "claude-haiku-5-5",
    base: "https://api.anthropic.com/v1",
    envName: "ANTHROPIC_API_KEY",
  },
  openai: {
    label: "OpenAI",
    defaultModel: "gpt-6-luna",
    base: "https://api.openai.com/v1",
    envName: "OPENAI_API_KEY",
  },
  deepseek: {
    label: "DeepSeek",
    defaultModel: "deepseek-flash",
    base: "https://api.deepseek.com",
    envName: "DEEPSEEK_API_KEY",
  },
} satisfies Record<CanvasApiProviderId, object>;

const providerIds = Object.keys(providers) as CanvasApiProviderId[];

export function isNamedApiProfile(
  profile: ModelProfile | undefined,
): profile is NamedApiProfile {
  return Boolean(profile?.provider && profile.key && profile.configId);
}

export function isModelProfileId(value: unknown): value is ModelProfileId {
  return value === "local" || value === "api";
}

function baseUrl(value: string | undefined): URL | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    if (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    ) {
      return url;
    }
  } catch {
    // A malformed endpoint must never be available for requests.
  }
}

export function loadModelProfiles(
  env: Record<string, string>,
  accountStorePath?: string,
) {
  const profiles: Partial<Record<ModelProfileId, ModelProfile>> = {};
  const legacy = baseUrl(env.PLANNER_BASE_URL);
  const legacyModel = env.PLANNER_MODEL?.trim();
  const minimumContext = Number(env.PLANNER_MIN_CONTEXT || 0);
  let defaultProfile: ModelProfileId | null = null;

  if (legacy && legacyModel) {
    const isLocal =
      ["localhost", "[::1]"].includes(legacy.hostname) ||
      /^127(?:\.\d{1,3}){3}$/.test(legacy.hostname) ||
      Boolean(env.PLANNER_ENGINE) ||
      minimumContext > 0;
    const id = isLocal ? "local" : "api";
    defaultProfile = id;
    profiles[id] = {
      id,
      base: legacy.href.replace(/\/+$/, ""),
      model: legacyModel,
      key: env.PLANNER_API_KEY,
      ...(isLocal && {
        server: "project",
        configId: randomUUID(),
        engine: env.PLANNER_ENGINE,
        thinkingOff: env.PLANNER_ENABLE_THINKING === "false",
        minimumContext: Number.isFinite(minimumContext) ? minimumContext : 0,
      }),
    };
  }

  const remote = baseUrl(env.PLANNER_REMOTE_BASE_URL);
  const remoteModel = env.PLANNER_REMOTE_MODEL?.trim();
  if (remote && remoteModel) {
    profiles.api = {
      id: "api",
      base: remote.href.replace(/\/+$/, ""),
      model: remoteModel,
      key: env.PLANNER_REMOTE_API_KEY,
    };
    defaultProfile ??= "api";
  }

  let accountStore: ApiAccountStore = { accounts: [] };
  let accountStoreUnreadable = false;
  try {
    accountStore = readApiAccountStore(accountStorePath);
  } catch {
    accountStoreUnreadable = true;
  }
  const environmentAccounts = providerIds.flatMap((provider) => {
    const key = env[providers[provider].envName]?.trim();
    return key
      ? [
          {
            id: `env:${provider}`,
            provider,
            label: "Configured key (.env)",
            model: providers[provider].defaultModel,
            key,
          },
        ]
      : [];
  });
  const accounts = () => [...environmentAccounts, ...accountStore.accounts];
  const legacyKeys = new Map(
    environmentAccounts.map(({ provider, key }) => [provider, key]),
  );
  let activeAccountId: string | undefined;

  function setApi(
    provider: CanvasApiProviderId,
    model: string,
    key: string,
    accountId?: string,
  ) {
    const current = profiles.api;
    const unchanged =
      current?.provider === provider &&
      current.model === model &&
      current.key === key &&
      activeAccountId === accountId;
    activeAccountId = accountId;
    profiles.api = {
      id: "api",
      provider,
      model,
      base: providers[provider].base,
      key,
      configId: unchanged && current.configId ? current.configId : randomUUID(),
    };
    defaultProfile ??= "api";
  }

  function activateAccount(account: SavedApiAccount) {
    setApi(account.provider, account.model, account.key, account.id);
  }

  const initialAccount =
    accounts().find(({ id }) => id === accountStore.selected) ??
    (profiles.api ? undefined : accounts()[0]);
  if (initialAccount) activateAccount(initialAccount);

  function saveAccountState(store: ApiAccountStore) {
    if (accountStoreUnreadable)
      return "The local API account file could not be read.";
    try {
      writeApiAccountStore(accountStorePath, store);
      accountStore = store;
    } catch {
      return "Could not save API accounts to local storage.";
    }
  }

  function containsCredential(value: string, proposedKey: string) {
    const keys = [
      proposedKey,
      ...accounts().map((account) => account.key),
      ...legacyKeys.values(),
    ];
    return keys.some((key) =>
      key.length >= 8 ? value.includes(key) : value === key,
    );
  }

  function configureApi(input: unknown) {
    const { action, accountId, id, provider, label, model, apiKey } = (input ??
      {}) as Record<string, unknown>;
    if (action === "select") {
      const account = accounts().find((item) => item.id === accountId);
      if (!account) return "Choose an available API account.";
      const error =
        accountStore.selected === account.id
          ? undefined
          : saveAccountState({ ...accountStore, selected: account.id });
      if (error) return error;
      activateAccount(account);
      return;
    }
    if (action !== undefined && action !== "save")
      return "Choose a supported API account action.";
    if (typeof provider !== "string" || !Object.hasOwn(providers, provider)) {
      return "Choose OpenAI, Anthropic, or DeepSeek.";
    }
    if (typeof model !== "string" || !/^[\w./:-]{1,120}$/.test(model.trim())) {
      return "Enter a valid model ID.";
    }
    if (
      apiKey !== undefined &&
      (typeof apiKey !== "string" ||
        !/^[\x21-\x7e]{1,1024}$/.test(apiKey.trim()))
    ) {
      return "Enter a single API key without spaces.";
    }
    const providerId = provider as CanvasApiProviderId;
    const modelId = model.trim();
    if (action === undefined) {
      const key =
        typeof apiKey === "string" ? apiKey.trim() : legacyKeys.get(providerId);
      if (!key) return "Enter an API key for this provider.";
      if (containsCredential(modelId, key))
        return "Enter the provider's model ID in the Model ID field.";
      legacyKeys.set(providerId, key);
      setApi(providerId, modelId, key);
      return;
    }

    if (
      typeof label !== "string" ||
      !/^[^\u0000-\u001f\u007f]{1,64}$/.test(label.trim())
    )
      return "Enter an account name up to 64 characters.";
    const previous = accountStore.accounts.find((account) => account.id === id);
    if (id !== undefined && (!previous || previous.provider !== providerId))
      return "Choose a saved account from this provider to edit.";
    const key = typeof apiKey === "string" ? apiKey.trim() : previous?.key;
    if (!key) return "Enter an API key for this account.";
    const name = label.trim();
    if (containsCredential(name, key) || containsCredential(modelId, key))
      return "Enter API keys only in the API key field.";
    if (
      accounts().some(
        (account) =>
          account.id !== id &&
          account.provider === providerId &&
          account.label.toLowerCase() === name.toLowerCase(),
      )
    )
      return "Use a unique account name for this provider.";
    const account = {
      id: previous?.id ?? randomUUID(),
      provider: providerId,
      label: name,
      model: modelId,
      key,
    };
    const nextAccounts = previous
      ? accountStore.accounts.map((item) =>
          item.id === account.id ? account : item,
        )
      : [...accountStore.accounts, account];
    const error = saveAccountState({
      accounts: nextAccounts,
      selected: account.id,
    });
    if (error) return error;
    activateAccount(account);
  }

  function activateLocal(profile: ModelProfile) {
    const current = profiles.local;
    const unchanged =
      current?.server === profile.server && current?.model === profile.model;
    profiles.local = {
      ...profile,
      configId: unchanged ? current?.configId : randomUUID(),
    };
    defaultProfile = "local";
  }

  function catalog() {
    const available = (["local", "api"] as const).flatMap((id) => {
      const profile = profiles[id];
      if (!profile) return [];
      const { model, provider, configId, server } = profile;
      return [{ id, model, provider, configId, server }];
    });
    const api = profiles.api;
    return {
      configured: Boolean(defaultProfile),
      model: defaultProfile ? (profiles[defaultProfile]?.model ?? null) : null,
      profiles: available,
      defaultProfile,
      apiProviders: providerIds.map((id) => ({
        id,
        label: providers[id].label,
        defaultModel: providers[id].defaultModel,
        keyConfigured: legacyKeys.has(id),
      })),
      apiAccounts: accounts().map(({ id, label, provider, model }) => ({
        id,
        label,
        provider,
        model,
        isEnv: id.startsWith("env:"),
      })),
      apiConfig: api?.provider
        ? {
            provider: api.provider,
            model: api.model,
            ...(activeAccountId ? { accountId: activeAccountId } : {}),
          }
        : undefined,
    };
  }

  return {
    profiles,
    catalog,
    activateLocal,
    configureApi,
    get defaultProfile() {
      return defaultProfile;
    },
  };
}
