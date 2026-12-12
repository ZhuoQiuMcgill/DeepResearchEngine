# INSE 691 Project

Live research workflow interface for the INSE 691 project.

For a packaged release follow [RUN.md](../RUN.md). For development run `npm ci`, `npm --prefix ui ci` and `npm run defense:ui` from the **repository root**. Open http://127.0.0.1:5178. The development port is fixed in `vite.config.ts`.

The following npm scripts are run from **ui/** unless a different directory is specified. `npm run build` creates the production build and `npm test` checks the interface and local server. See the [workflow guide](docs/guide.md).

### Pick a model

Open **Model** in the bottom composer. Local services, saved API accounts and available native LangGraph profiles are selected here; runs share the central workflow and report views.

- **Local models** shows a service selector, a model selector and public or API web search choices. Run the server first and click **Refresh** to read its catalog. To configure the project endpoint, set `PLANNER_BASE_URL` and `PLANNER_MODEL` in the ignored UI `.env.local`. Run `npm run dev:ui` for an existing service. Use `npm run dev` to start a configured NInfer or llama.cpp installation.
- **Anthropic**, **OpenAI** and **DeepSeek** group saved API accounts. Use **Add account** for a name, model ID and key. Choose among saved accounts with the dropdown. Keys persist in plaintext on the local server in the ignored `local/canvas-api-accounts.json` file. Environment credentials can appear as account choices.
- For local generation, **Web search** defaults to public search. Choosing a saved account for web search sends the question and search task instructions to that API provider and may incur charges. Selecting the provider for generation also routes planning and task outputs through its API.
- To connect an OpenAI-compatible endpoint outside these provider presets, set `PLANNER_REMOTE_BASE_URL`, `PLANNER_REMOTE_MODEL` and, if needed, `PLANNER_REMOTE_API_KEY` in the ignored UI `.env.local`. Never give a key a `VITE_` prefix.

If you previously put an API endpoint in `PLANNER_BASE_URL`, move its URL, model, and key to the three `PLANNER_REMOTE_*` fields before starting the local model. The local launcher writes `PLANNER_BASE_URL` and `PLANNER_MODEL` for Qwen. Clear `PLANNER_API_KEY` if it held the remote key.

The API provider receives the question and the inputs needed for each model call, which can include output from earlier tasks. Local and custom OpenAI-compatible profiles use DuckDuckGo by default.

### Live research workflow

Use **New session** in the left sidebar to begin, or reopen **Recent runs**. [Search, pin or delete a saved run](docs/guide.md#find-a-saved-run) in the same browser. Enter the question in the bottom composer, choose a model, select **EBD** or **Baseline**, set the allowance and press the **Start research** arrow. Planning is automatic and the workflow appears during execution.

For Studio Local and API models, **Agent budget** accepts 1–64 and includes the planner, all coverage reviews, follow-ups and final writing. One agent combines research and writing; two agents split those jobs. Studio **EBD** plans around the environment, constraints and conflicts, binds claims to notes and preserves explicit uncertainty while revisiting gaps within the remaining budget. Studio **Baseline** directly decomposes the request, permits at most one optional gap-search round and synthesizes the available findings. Both preserve explicit searcher and Reader counts and the same request guardrails. **Add search**, when available, uses remaining Studio capacity. Pause takes effect between groups of active tasks. Stop cancels all in-flight Studio requests.

Native **LangGraph** profiles such as **haiku** and **luna** appear separately in the model menu when configured. They run the full project's selected EBD or Baseline strategy, with a researcher allowance of 1–12. These official graphs and the Studio variants have different orchestration. Compare strategies using the same execution path, exact question, model and allowance. Full run records are stored under `local/ui-runs/`.

The central horizontal **Workflow** supports pan and zoom. The board hides a direct line when the same steps already connect through an intermediate path. Select the destination to see the input records and control steps. Drag the vertical dividers to resize both panels. Double-click to restore the default, or focus a divider and use the arrow keys or Enter. The browser remembers panel widths. Clicking a node opens **Attributes** in the right panel, with instructions, inputs, outputs and available metrics. **Timeline** uses a shared time scale. Each bar shows when an agent started and how long it ran, including any pauses. Expand a row to see its events and recorded sources, then choose **View attributes** for details. On smaller screens, one side panel opens at a time. On phones, it sits below the workspace. The central **Final report** tab displays the Markdown output and **Report checks**, which compare cited URLs with recorded sources. See the [software and report acceptance guide](../docs/testing-acceptance.md).

### Live model performance

The **64K** control beside the agent budget sets the output limit for each Studio or LangGraph model call. Choose a preset or enter 1,024–64,000 tokens. The browser remembers the setting for future runs. A larger limit can increase latency and cost, especially across parallel API calls. Providers can reject values above their model limits. Use a smaller preset in that case. The CLI retains its profile defaults.

Click a workflow node and open **Attributes** to see its performance data. The app polls telemetry every 750 ms and displays provider-reported token counts, timings, context size, and request settings where the provider supplies them. The timeline displays elapsed wall time, including pauses. Session usage resets when the app server restarts.

The NInfer preset requests a 262144-token context and four concurrent generations on a fresh launch. KV cache is shared across active requests. llama.cpp Q4 is a selectable backup. Set `PLANNER_CUDA_VISIBLE_DEVICES` in `.env.local` to select a GPU for NInfer.



### Default local model: NInfer / 256K
`npm run dev` starts or reuses the configured local model. For a new NInfer launch, set `PLANNER_NINFER_BIN` and `PLANNER_NINFER_MODEL_PATH` in `.env.local`. Set `PLANNER_NINFER_LIBRARY_PATH` if the installation requires extra shared libraries. For llama.cpp, use `PLANNER_LLAMA_BIN` and `PLANNER_LLAMA_MODEL_PATH`. On Windows these paths refer to files inside WSL.

- `npm run model:ninfer`: switch this project's owned model to NInfer on port 18086.
- `npm run model:q4`: switch it to llama.cpp Q4_K_M, Q4 KV, MTP2, 256K on port 8002.
- Run `npm run model:start` to start or reuse the selected engine. An existing service keeps its current concurrency.
- After stopping research, run `npm run model:start -- --engine ninfer --concurrency 4 --switch` from the UI installation that owns the running service to reload a matching NInfer process with up to four slots. Choose 1–6 slots based on available GPU memory. Use 6 to accommodate the largest Baseline wave if the runtime has capacity. A service with fewer slots can queue model calls while web searches overlap. Only single-slot mode enables MTP. The llama.cpp backup keeps its own settings.

A successful switch writes the endpoint, alias, engine and 256K minimum into ignored `.env.local`. Restart the UI server to reload them. Switching stops only a matching PID recorded by this project. Runtime logs are in ignored `.local-runtime/model.log`. Install model files, engines and CUDA dependencies locally.

Context is read from the active engine: `/v1/models` for NInfer, `/props` for llama.cpp. Planning refuses an active window below 262144. The response adapter uses streaming text and provider usage/timing fields; absent live counters remain blank rather than being guessed. Configuration status does not itself mean successful inference. Studio uses `/api/node` with up to four concurrent Searchers in EBD and six in Baseline, each with separate telemetry. Other roles run exclusively.


### Studio execution and final report
Each local Searcher uses its planned public search terms or task label. Check the provider, effective query and source scope in **Attributes**. DuckDuckGo returns up to ten snippets. A challenge or rate limit pauses attempts there for two minutes. Current topics can fall back to Google News or GDELT, and background topics to Wikipedia or Crossref. For supported topics, bundled references are labeled explicitly. Headline and index records cannot establish claims about full articles. Selecting an API account for search instead sends the request to that provider and can incur charges.

Studio groups ready searches by strategy (EBD up to four, Baseline up to six). The plan and budget may call for fewer. The timeline shows overlapping requests. A failed branch contributes a missing-data notice. A search cut short at its token limit can contribute recovered source metadata only. Partial generated prose is discarded. The writer receives the limitations and the run is marked **With gaps**. If all searches fail, or the final writer fails, the run stops without a completed report. A malformed plan may use a disclosed local replacement after validation. Credentials, transport failures and refusals still produce errors.

An explicit second-stage count such as `8 for review` requires eight Reader nodes. The writing path must receive all branches. Search snippets can be incomplete or stale, so the model is instructed to disclose missing dates and statistics.

Node metrics are correlated by request ID and saved with completed events. Earlier runs may have empty metrics where the data was unavailable.

### Reproduce a full LangGraph comparison

From the repository root, configure supported provider credentials in the ignored root `.env`, then run:

```sh
npm run research -- --strategy ebd --model haiku --task ebd --researchers 2
npm run research -- --strategy baseline --model haiku --task ebd --researchers 2
```

The `ebd` task preserves the fixed question `What is EBD (Environment Based Design)?`. Use `--question "Your exact question"` for another request and `--model luna` for that configured profile. CLI records default to `local/runs/`. Hold the question, profile, researcher allowance and other run settings constant when comparing strategies. `npm run test:acceptance`, `npm run evaluate` and `npm run check:report` from the repository root run the packaged regression and fixed-fixture checks without live model calls.
