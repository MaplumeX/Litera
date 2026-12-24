# ADR: Chat-first Agent mode with derived provenance and lexical retrieval

Status: implemented

## Problem

Agent mode originally mirrored Reading mode with the two panes swapped, keeping the Book renderer visible in a 22–60% side pane. In practice, readers in Agent mode read the assistant's answers rather than the Book itself; the side pane wasted space, hiding it broke TOC access and left prompt chapter context stale, and simply hiding the Book turned it into an opaque black box where readers could not tell what the assistant read or whether quotes were fabricated.

## Decision

Agent mode (`readerMode === "agent"`) is chat-first, treating the Book as an auditable retrieval source without changing Reading mode:

- **Collapsed Book pane by default**: The Book pane starts collapsed when no saved `lastLayout.bookCollapsed` exists, while `ReaderView` stays mounted so the book worker and TOC stay intact. The Book pane remains openable on demand.
- **TOC as a discussion-scope panel**: Picking a chapter from the TOC sets the prompt's `chapterHref` scope independently of the Book pane's page position, reusing existing prompt context plumbing.
- **Derived provenance (zero persistence)**:
  - **Source summaries** are derived per assistant turn from existing `read_chapter` and `search_in_book` tool calls/results, flagging partial chapter reads.
  - **Inline Citations** use `[quote](cite:chapterIndex)` Markdown links for verbatim quotes only and are verified against the Book text at render time (`verified` / `relocated` / `unverified`) via `locateQuote`, expanding in place with an optional jump into the Book. Neither source summaries nor verification checks are persisted in Sessions or the Sync Manifest.
- **Lexical retrieval + whole-chapter reads**: Retrieval stays lexical (`search_in_book`) paired with chapter part counts exposed in `bookSnapshot` so the model can fetch full chapters cleanly via `read_chapter`.

## Alternatives considered

- **Hiding the Book pane with no in-chat provenance** — Rejected because readers could not audit coverage or catch fabricated quotes.
- **Auto-following the conversation inside the Book pane** — Rejected because it pulled readers back into raw text against the chat-first workflow.
- **Removing the Book pane from Agent mode completely** — Rejected so readers can still inspect full passages and Annotations on demand.
- **Semantic / embedding search over the Book** — Explicitly rejected (`wontfix` during implementation): retrieval stays lexical (`search_in_book`) plus whole-chapter reads, avoiding local embedding pipelines, index storage, or extra API dependencies.
- **Persisting source summaries or citation verification results** — Rejected to avoid Session/Manifest schema bloat; both are deterministic views over existing tool calls and Book text.
- **Allowing paraphrases as Citations** — Rejected because only verbatim quotes can be mechanically checked against the Book text.

## Consequences

- Zero changes to Session JSONL storage, Sync Manifest, or Reading mode.
- Every quote marked as a Citation is live-checked on render, surfacing hallucinated or misattributed quotes immediately without stale cached flags.
- Because retrieval is strictly lexical, conceptual queries rely on TOC navigation and whole-chapter reading rather than vector similarity search.
- Keeping `ReaderView` mounted while collapsed preserves book-worker availability at the cost of holding the hidden renderer instance in memory.
