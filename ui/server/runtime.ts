export async function modelRuntime(
  base: string,
  model: string | undefined,
  engine: string | undefined,
  key: string | undefined,
  signal: AbortSignal,
) {
  const headers = key ? { Authorization: `Bearer ${key}` } : undefined;
  if (engine === "ninfer" || engine === "ollama" || engine === "lmstudio") {
    const r = await fetch(`${base}/models`, {
      headers,
      signal,
      redirect: "error",
    });
    if (!r.ok) throw new Error("Model unavailable");
    const data = await r.json();
    const m = data.data?.find(
      (item: any) =>
        item.id === model &&
        (engine !== "ninfer" || item.owned_by === "ninfer"),
    );
    if (!m) throw new Error("Expected model not found");
    return {
      context: m.max_model_len ?? m.context_length ?? null,
      slots: null,
      engine:
        engine === "ninfer"
          ? "NInfer"
          : engine === "ollama"
            ? "Ollama"
            : "LM Studio",
      modelFile: engine === "ninfer" ? "Mixed NVFP4 / FP8" : null,
      checked: Date.now(),
    };
  }
  const r = await fetch(`${base.replace(/\/v1$/, "")}/props`, {
    headers,
    redirect: "error",
    signal,
  });
  if (!r.ok) throw new Error("Model unavailable");
  const p = await r.json();
  return {
    context: p.default_generation_settings?.n_ctx ?? null,
    slots: p.total_slots ?? null,
    engine: p.build_info ? `llama.cpp ${p.build_info}` : null,
    modelFile:
      typeof p.model_path === "string"
        ? p.model_path.split(/[\\/]/).pop()
        : null,
    checked: Date.now(),
  };
}
