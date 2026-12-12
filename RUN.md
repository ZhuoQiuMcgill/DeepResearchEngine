# INSE 691 | DeepResearch Engine

Group 7 · Working prototype · December 2026

## Start here

Extract the **entire** ZIP to a writable folder. Install Node.js 22 with npm. The reference environment used Windows, Node.js 22.15.0 and npm 11.19.0. Use the same operating system for installation and execution. First launch needs internet access to the npm registry and may take a few minutes.

**Windows**. Double-click **Start-Research-Studio.cmd** inside the extracted folder. Leave the terminal open. The launcher installs missing dependencies from the two lockfiles, builds the UI when needed and opens the local website. Stop it with Ctrl+C.

**Terminal on Windows, macOS or Linux**. From the extracted folder that contains this guide, run the following command.

```sh
node scripts/start-studio.mjs
```

If the browser does not open, go to [Research Studio](http://127.0.0.1:5178/). To use another port, run `node scripts/start-studio.mjs --port 5187 --no-open` and open [port 5187](http://127.0.0.1:5187/). Opening the HTML file directly bypasses the application server.

## Check the package without a model or key

After initial installation, run the following commands from the same folder. These checks do not require the website to be open. A clean machine may also install explicitly with `npm ci` and `npm --prefix ui ci`.

```sh
npm run test:acceptance
npm run evaluate
npm run check:report
```

The first command runs engine and UI regression tests. The second scores two fixed pairs of reference answers and checks note screening. Each passing answer should score 4/4 and each failing answer 0/4. The final command checks two valid and two deliberately defective reports. Expected scores are 8/8 and 4/8 for the date conflict, then 8/8 and 3/8 for the untrusted report. The defective controls should be rejected. These commands do not call a live research model.

## Run the interactive prototype

1. Use **New session** in the left sidebar to begin. **Recent runs** reopens saved work. Enter the question in the composer at the bottom of the screen; the workflow appears as execution proceeds.
2. Open the composer's **Model** menu. Under **Local models**, choose a running service and one of its available models. Presets include NInfer, llama.cpp, Ollama and LM Studio. Choose public web search or a saved API account for searches. The package contains no model weights and starts no inference service. For another endpoint, see `ui/README.md`.
3. Alternatively choose an **Anthropic**, **OpenAI** or **DeepSeek** account. **Add account** accepts a name, supported model ID and your own API key. Use a model with provider web-search access. Configured native **LangGraph** profiles, such as **haiku** and **luna**, appear separately in the same model menu when available. All live searches need internet access; provider requests can incur charges.
4. Choose **EBD** or **Baseline** in the composer. For Studio models, set **Agent budget** from 1 to 64. It caps all tasks, including planning, reviews, follow-ups and writing. One agent combines search and writing; two agents split them. Studio EBD frames the environment, constraints and conflicts, binds findings to notes and revisits evidence gaps as budget permits. Studio Baseline decomposes the question directly and permits at most one optional gap round before synthesis. These are Studio execution variants. Selecting a native LangGraph profile instead runs the full project's EBD or Baseline graph with a **researcher** allowance from 1 to 12.
5. Try **How can Environment-Based Design guide an AI research workflow? Compare the proposed steps with published examples and flag missing support.** With a Studio model, choose a budget of 12 and press the **Start research** arrow. Planning runs automatically. The central horizontal **Workflow** grows during the run; use its pan and zoom controls. Open a node to select **Attributes** in the right panel and inspect its instructions, inputs, outputs and available metrics. **Timeline** uses a shared time scale. Each bar shows when an agent started and how long it ran, including any pauses. Expand a row to see its events and recorded sources, then choose **View attributes** for details. On smaller screens, one side panel opens at a time. On phones, it sits below the workspace. Pause takes effect between Studio tasks; Stop cancels active work. Where available, **Add search** uses remaining Studio capacity. Explicit searcher counts restrict additions.
6. Open the **Final report** tab and **Report checks**. Compare citations with recorded sources and download the Markdown. Recent Studio runs are retained in this browser. The model may use bundled course references when public search is unavailable for this example; inspect the source labels. Task counts and results may vary.

## Test a local model on the two fixed cases

Keep the server running with a compatible **Local** model. In a second terminal at the project root run `npm run evaluate:local`. It sends one Analyst request per case to Studio on port 5178. It supplies fixed source notes without web search, planning, review or retries. It prints the actual answers, rubric checks, request time and available token counts. It exits with code 1 if a request fails or a criterion is missed. A request error has no score. For one case on another port, use `npm run evaluate:local -- --case dated-conflict --port 5187`. The other case ID is `untrusted-report`. The browser tab may be closed during this CLI check.

The measured answers and scores from the December 11 local run are in [docs/local-single-turn.json](docs/local-single-turn.json). The second answer correctly identified the false source instruction but repeated its wording while explaining it. The literal scoring rule flagged that phrase. Read the answer alongside the individual checks.

## Compare the full LangGraph strategies

Copy the root `.env.example` to `.env` and configure your own supported provider credentials before starting the server. Choose an available native **LangGraph** profile in the composer's model menu, select **EBD** or **Baseline**, set a researcher allowance from 1 to 12 and press the **Start research** arrow. Repeat with the exact same question, model and allowance for the other strategy. The researcher allowance counts researchers; the Studio agent budget counts every task. Studio variants and full LangGraph runs use different orchestration and should be compared within their own execution path.

Full LangGraph run records are stored under `local/ui-runs/`. To inspect a completed record, substitute its directory in `npm run check:report -- --run "local/ui-runs/<run-id>"`. An exit code of 1 flags a report requiring review.

The same experiment engine is available from the terminal. For example, run the fixed question without rewriting it:

```sh
npm run research -- --strategy ebd --model haiku --task ebd --researchers 2
npm run research -- --strategy baseline --model haiku --task ebd --researchers 2
```

For another question use `--question "Your exact question"`; choose a configured profile such as `haiku` or `luna` with `--model`. CLI records default to `local/runs/`. Keep the question, profile, researcher allowance and other settings unchanged for reproducible comparisons. An optional billed evaluation, `npm run evaluate -- --case dated-conflict --profile haiku --researchers 2`, compares one tool-free model turn against the EBD engine. Its single-turn control differs from Studio's one-agent web research mode.

## Privacy and troubleshooting

- Use a trusted computer. Saved account keys are stored in plaintext in `local/canvas-api-accounts.json`. The selected API provider receives request text and task inputs. The local model option still uses external search unless it falls back to labeled references. Do not include credentials, browser data or personal run logs in a redistributed package.
- If a server lists no models, start the matching inference service, load a compatible chat model and click **Refresh**. No provider credentials are supplied with the ZIP.
- Public search tries DuckDuckGo first. A challenge or rate limit pauses further attempts there for two minutes. For other topics, the app sends search terms to Google News or GDELT for recent headlines, or to Wikipedia and Crossref for background. Headlines and publication records can support only limited conclusions. Inspect **Source scope** before using them. If no service provides sources, the task stops. A paid account is used only when selected.
- A public search can return no usable sources. Retry later or choose an authorized web-search account. Studio schedules up to four independent searches in EBD or six in Baseline. The available tasks and agent allowance may reduce that number. One failed search can leave a gap in the report. If every search fails, the run stops. An optional review failure allows the writer to proceed with a limitation.
- Use **64K** beside the agent allowance to choose a per-call output limit from 1,024 to 64,000 tokens. The default is 64,000. This is independent of context length and agent count. Reduce it if the provider rejects it. Large outputs can cost more. For NInfer concurrency and hosted search options, see [the UI guide](ui/README.md).
- For an installation failure, check that the terminal is in the extracted folder, confirm `node --version`, then run the two clean-install commands above followed by `npm --prefix ui run build`. Do not share a Windows dependency directory with WSL.

The Windows command file is a launcher for a Node.js prototype. The shared startup script provides a single entry point for a future desktop wrapper.
