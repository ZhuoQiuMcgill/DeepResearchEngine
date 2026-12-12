/** Proposed independent backend contract. Not enabled by the demo UI. */
import { clean, type Workflow, type RunEvent } from "./workflow";

export type CanvasApiProviderId = "openai" | "anthropic" | "deepseek";
export type LocalServer = { id: string; label: string };
export type LocalModel = { id: string; context: number | null };
export type LocalModelSelection = {
  action: "select-local";
  server: string;
  model: string;
  searchAccountId?: string;
};
export type CanvasApiProvider = {
  id: CanvasApiProviderId;
  label: string;
  defaultModel: string;
  keyConfigured: boolean;
};
export type CanvasApiConfig = {
  provider: CanvasApiProviderId;
  model: string;
  accountId?: string;
};
export type CanvasApiCredentials = CanvasApiConfig & { apiKey?: string };
export type CanvasApiAccount = {
  id: string;
  label: string;
  provider: CanvasApiProviderId;
  model: string;
  isEnv: boolean;
};
export type CanvasApiAccountMutation =
  | ({ action: "save"; id?: string; label: string } & CanvasApiCredentials)
  | { action: "select"; accountId: string };

export async function startRemoteRun(
  baseUrl: string,
  workflow: Workflow,
  signal?: AbortSignal,
): Promise<string> {
  const response = await fetch(`${baseUrl.replace(/\/$/, "")}/runs`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workflow: clean(workflow) }),
    signal,
  });
  if (!response.ok) throw new Error(`Run request failed (${response.status})`);
  const body = await response.json();
  if (typeof body.runId !== "string" || !body.runId)
    throw new Error("Backend returned no run ID.");
  return body.runId;
}
export function subscribeRun(
  baseUrl: string,
  runId: string,
  onEvent: (event: RunEvent) => void,
  onError: (error: Error) => void,
): () => void {
  const stream = new EventSource(
    `${baseUrl.replace(/\/$/, "")}/runs/${encodeURIComponent(runId)}/events`,
  );
  stream.onmessage = (message) => {
    try {
      const e = JSON.parse(message.data);
      if (
        !["running", "done", "failed"].includes(e.status) ||
        !["id", "nodeId", "label", "message", "time"].every(
          (k) => typeof e[k] === "string",
        )
      )
        throw new Error("Invalid run event.");
      onEvent(e);
    } catch (error) {
      onError(error as Error);
    }
  };
  stream.onerror = () => {
    stream.close();
    onError(new Error("Run event stream disconnected."));
  };
  return () => stream.close();
}
