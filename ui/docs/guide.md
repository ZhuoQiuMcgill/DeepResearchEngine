# Research Studio user guide

Install and start the application using [RUN.md](../../RUN.md). For local server setup see the [UI README](../README.md).

## Start a session

Choose **New session** in the left sidebar, or select an entry under **Recent runs** to reopen saved work. Type the exact research question into the bottom composer.

Open the composer's **Model** menu. **Local models** lets you choose a running service, one of its available models and either public web search or an API account for searches. **Anthropic**, **OpenAI** and **DeepSeek** offer saved accounts; **Add account** configures another account. Provider generation and search may incur charges. Available native **LangGraph** profiles, including **haiku** and **luna** when configured, appear separately in this same menu.

Select **EBD** or **Baseline**. With a Studio Local or API model, **Agent budget** accepts 1–64 and counts planning, searches, reviews, follow-ups and writing across the whole run. The system can finish early. One agent searches and writes; two agents split those jobs. Studio EBD frames the environment, constraints and conflicts, binds findings to supplied notes and revisits evidence gaps as budget permits. Studio Baseline decomposes the request directly, allows at most one optional gap-search round and then synthesizes findings. Both retain explicit uncertainty and respect requested role counts.

A native LangGraph model runs the full project's selected EBD or Baseline graph and uses a **researcher** allowance of 1–12 instead. These graphs and the Studio variants have different orchestration. For a strategy comparison, keep the execution path, exact question, model and allowance the same.

Choose **64K** beside the budget to adjust **Output limit per call**. Presets range from 4K to 64K. You can type an integer from 1,024 to 64,000. The default is 64,000 tokens per model response. Keep the same limit when comparing runs. Larger outputs can increase cost and latency. Provider limits still apply.

Press the **Start research** arrow. Planning runs automatically; the workflow appears as execution proceeds.

## Follow the work

Keep this browser tab open. The central horizontal **Workflow** reveals tasks as execution proceeds and supports pan and zoom. Running nodes show activity; completed and failed nodes retain their results and status.

Drag either divider to change panel width. Double-click it to reset. The browser remembers your choices. The canvas hides redundant paths to keep the workflow readable. Click a node to open **Attributes** in the right panel and see its inputs, including those without a separate line. Inspect its instructions, inputs, output and available performance data. **Timeline** uses a shared time scale. Each bar shows when an agent started and how long it ran, including any pauses. Expand a row to see its events and recorded sources, then choose **View attributes** for details. On smaller screens, one side panel opens at a time. On phones, it sits below the workspace.

For Studio runs, **Add search** is available before writing when capacity remains. Explicit searcher counts restrict additions. The question and remaining budget determine how many independent tasks can start together. The maximum is four for EBD and six for Baseline. Inspect the tool, query and search scope for each public search. Pause waits for the current group. Stop cancels its active requests. Missing branches, recovered source metadata and optional review failures appear as limitations. If every search fails or the final writer cannot finish, the run stops without a completed report.

## Check the result

Open the central **Final report** tab and download the Markdown. **Report checks** examines the writer output, recorded sources and citation URLs. Read the underlying sources before accepting important claims. Source labels identify provider searches or bundled references used when public search was unavailable.

## Find a saved run

**Recent runs** saves completed, failed and stopped runs in this browser for this site and port, subject to browser storage limits. It imports the records remaining from the old five-run list. The earlier app discarded older entries when it saved the list, so those entries cannot be reconstructed from that list.

Use the magnifying glass to search all saved runs by question, model, strategy, status or date. Pin a run to keep it at the top. After 20 matches, **Show earlier runs** loads another 20. To remove a single saved run, use its trash icon and confirm **Delete** or choose **Cancel**. Deletion affects only that browser's copy. It leaves downloaded reports and engine files intact.

Full LangGraph records are stored on the server under `local/ui-runs/`. See [RUN.md](../../RUN.md) for report-checking commands and reproducible CLI runs. A Studio one-agent web research run differs from the tool-free single-turn evaluation control.
