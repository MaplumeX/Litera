# ADR: Two-tier non-blocking session context maintenance

Status: implemented

## Problem

Litera's initial compaction was a direct port of pi's coding-agent compaction: it ran synchronously before prompts and before `prompt_end` (blocking streaming and locking input), ignored the stop button, failed to recover from context overflow errors, used fixed token thresholds that broke 32k models and wasted tokens on 1M models, summarized with a coding-task template, and paid LLM summarization calls to retain re-fetchable `read_chapter` Book text.

## Decision

Session context maintenance runs in two tiers, cheapest first, off the reader's critical path:

1. **Tier 1 — Zero-LLM Pruning (`context_prune`)**: Persisted as a cumulative Session entry (`throughEntryId`) that clears older `read_chapter`, `search_in_book`, and `get_toc` tool result bodies in the model-facing `contextBranch` projection, replacing them with short re-read placeholders while preserving `toolCallId`/`toolName` pairing. Pruning runs in a single batch up to the latest user turns fitting `keepRecent` (never per-turn sliding eviction), produces no visible transcript marker, and leaves `activeBranch` (UI transcript, source summaries, Citations, tool cards) untouched.
2. **Tier 2 — Reading-oriented Compaction**: Triggered only when post-prune context still exceeds `compactAt`. Summarizes older turns with a reading-domain template (book/scope discussed, reader's questions/positions, key points, verbatim Citations with `chapterIndex`, open questions), cutting cleanly on a user message together with its preceding `readingContext` entry.

Thresholds scale with the model's `contextWindow` (`pruneAt = min(50%, 100k)`, `compactAt = window - min(16k, 15%)`, `keepRecent = min(25%, 40k)`, `summaryMaxTokens = min(8k, 10%)`; disabled for `window <= 0`). Post-turn maintenance runs asynchronously after `prompt_end` (unlocking input) with its own `AbortController`; incoming prompts await in-flight maintenance. Pre-prompt checks prune synchronously and only compact if context cannot fit. Context-overflow failures (`isContextOverflow`) trigger forced prune + compact and one automatic retry.

Guided sessions layer a dedicated sliding-window relay on top of this runtime; see [guided sliding context and dual-layer memory](2026-11-26-guided-sliding-context-and-memory.md).

## Alternatives considered

- **Synchronous pre-/post-turn compaction before unlocking input** — Rejected because waiting on an LLM summary call delayed streaming and locked the composer after every threshold crossing.
- **Relying on LLM Compaction alone for Book-reading tool results** — Rejected because Book text is cheaply re-fetchable via `read_chapter` and does not justify LLM summarization cost.
- **Per-turn sliding-window pruning** — Rejected because mutating the prefix every turn busts provider Prompt Cache hits; batch pruning keeps prefixes stable between prunes.
- **Fixed token thresholds and coding-agent summary template** — Rejected because fixed budgets failed on small windows and overspent on large windows, while coding slots dropped reading-specific state.
- **Manual compaction trigger, context-usage meter, and visible transcript markers for Pruning** — Explicitly rejected/out of scope to keep context maintenance invisible until Compaction actually summarizes conversation history.

## Consequences

- Most long reading Sessions stay within budget using zero-LLM Pruning alone, preserving provider Prompt Cache stability between batches and keeping full tool output intact in the visible transcript.
- No Rust persistence changes are required (arbitrary Session JSONL entry types are already accepted); older app versions harmlessly ignore `context_prune` entries and send full tool results.
- Overflow errors recover automatically once; if forced compaction fails or the retry still overflows, the error surfaces normally without looping.
- Failed background compaction shows a non-blocking failure state on the `CompactionNotice` card without retrying automatically until the next turn.
