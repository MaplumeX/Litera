import type { BookTocEntry } from "@/agent/book/book-content";
import type { GuideChapterRun } from "@/lib/guide-document";

export interface GuideChapterPass {
  run: GuideChapterRun;
  runIndex: number;
  passNumber: number;
}

export interface GuideChapterEntry {
  chapterIndex: number;
  chapterTitle: string;
  ancestors: string[];
  passes: GuideChapterPass[];
  latestPass: GuideChapterPass;
  totalSteps: number;
  totalQuestions: number;
  hasLatest: boolean;
}

export interface GuideChapterTreeNode {
  /** Stable key for expand/collapse state and React reconciliation. */
  key: string;
  label: string;
  depth: number;
  /** Present when this node itself is a guided chapter (leaf or guided parent). */
  chapter?: GuideChapterEntry;
  children: GuideChapterTreeNode[];
  /** Count of guided chapters inside this subtree (including self if `chapter` is set). */
  chapterCount: number;
  /** True when any guided chapter in this subtree contains the latest run. */
  hasLatest: boolean;
  /** True when any guided chapter in this subtree contains the active run. */
  hasActive: boolean;
}

export interface GuideChapterTreeResult {
  nodes: GuideChapterTreeNode[];
  /** Flat list of grouped guided chapters (in tree order when hierarchical, else first-seen order). */
  chapters: GuideChapterEntry[];
  /** True when at least one node in `nodes` is collapsible (has children). */
  hasHierarchy: boolean;
  /** Keys of all collapsible nodes (in DFS order). */
  collapsibleKeys: string[];
  /** Ancestor keys that must be expanded to reveal `activeRunId`. */
  activeBranchKeys: string[];
  /** Lookup map from `chapterIndex` to its trimmed TOC ancestors. */
  ancestorsByChapter: Map<number, string[]>;
}

function normalizeLabel(label: string): string {
  return label.replace(/\s+/g, " ").trim();
}

function segmentPathKey(segments: readonly string[]): string {
  return segments.join("\0");
}

function compactPureFolders(nodes: GuideChapterTreeNode[], depth: number): GuideChapterTreeNode[] {
  return nodes.map((node) => {
    let current = node;
    const labels = [current.label];
    while (
      !current.chapter &&
      current.children.length === 1 &&
      !current.children[0].chapter
    ) {
      current = current.children[0];
      labels.push(current.label);
    }
    return {
      ...current,
      label: labels.join(" › "),
      depth,
      children: compactPureFolders(current.children, depth + 1),
    };
  });
}

function recomputeStats(
  node: GuideChapterTreeNode,
  activeRunId: string,
): { chapterCount: number; hasLatest: boolean; hasActive: boolean } {
  let chapterCount = node.chapter ? 1 : 0;
  let hasLatest = Boolean(node.chapter?.hasLatest);
  let hasActive = Boolean(
    node.chapter?.passes.some((pass) => pass.run.id === activeRunId),
  );

  for (const child of node.children) {
    const childStats = recomputeStats(child, activeRunId);
    chapterCount += childStats.chapterCount;
    if (childStats.hasLatest) hasLatest = true;
    if (childStats.hasActive) hasActive = true;
  }

  node.chapterCount = chapterCount;
  node.hasLatest = hasLatest;
  node.hasActive = hasActive;
  return { chapterCount, hasLatest, hasActive };
}

/**
 * Group guided `runs` by `chapterIndex` and arrange them into a pruned TOC tree
 * using `bookToc` ancestor paths when hierarchical metadata is available.
 *
 * - Only ancestor paths containing at least one guided chapter are retained.
 * - Single-child pure folder chains are compacted (`Part 1 › Chapter 3`) to save
 *   indentation depth in narrow popovers and mobile sheets.
 * - When `bookToc` is absent or flat (no guided chapter has ancestors or guided
 *   children), returns a flat single-level list preserving first-seen run order.
 */
export function buildGuideChapterTree(
  runs: readonly GuideChapterRun[],
  activeRunId: string,
  bookToc?: readonly BookTocEntry[],
): GuideChapterTreeResult {
  const totalRuns = runs.length;
  const tocByIndex = new Map<number, BookTocEntry>();
  if (bookToc) {
    for (const entry of bookToc) {
      if (!tocByIndex.has(entry.index)) tocByIndex.set(entry.index, entry);
    }
  }

  const grouped: GuideChapterEntry[] = [];
  const byChapter = new Map<number, GuideChapterEntry>();
  const ancestorsByChapter = new Map<number, string[]>();

  runs.forEach((run, runIndex) => {
    let group = byChapter.get(run.chapterIndex);
    if (!group) {
      const tocEntry = tocByIndex.get(run.chapterIndex);
      const ancestors = tocEntry
        ? tocEntry.ancestors.map(normalizeLabel).filter(Boolean)
        : [];
      ancestorsByChapter.set(run.chapterIndex, ancestors);
      group = {
        chapterIndex: run.chapterIndex,
        chapterTitle: run.chapterTitle,
        ancestors,
        passes: [],
        latestPass: { run, runIndex, passNumber: 1 },
        totalSteps: 0,
        totalQuestions: 0,
        hasLatest: false,
      };
      byChapter.set(run.chapterIndex, group);
      grouped.push(group);
    }
    const pass: GuideChapterPass = {
      run,
      runIndex,
      passNumber: group.passes.length + 1,
    };
    group.passes.push(pass);
    group.latestPass = pass;
    group.totalSteps += run.steps.length;
    group.totalQuestions += run.sideThreads.length;
    if (runIndex === totalRuns - 1) group.hasLatest = true;
  });

  const hasAnyAncestors = grouped.some((entry) => entry.ancestors.length > 0);
  if (!hasAnyAncestors) {
    const nodes: GuideChapterTreeNode[] = grouped.map((entry) => ({
      key: `ch-${entry.chapterIndex}`,
      label: entry.chapterTitle,
      depth: 0,
      chapter: entry,
      children: [],
      chapterCount: 1,
      hasLatest: entry.hasLatest,
      hasActive: entry.passes.some((pass) => pass.run.id === activeRunId),
    }));
    return {
      nodes,
      chapters: grouped,
      hasHierarchy: false,
      collapsibleKeys: [],
      activeBranchKeys: [],
      ancestorsByChapter,
    };
  }

  // Sort in Book TOC order when hierarchy is present so sibling sections under
  // the same parent stay grouped cleanly even after non-linear jumps.
  const ordered = [...grouped].sort((a, b) => a.chapterIndex - b.chapterIndex);

  const roots: GuideChapterTreeNode[] = [];
  const nodeByPath = new Map<string, GuideChapterTreeNode>();

  const ensureFolder = (segments: string[]): GuideChapterTreeNode => {
    const key = `folder:${segmentPathKey(segments)}`;
    const existing = nodeByPath.get(key);
    if (existing) return existing;

    const label = segments[segments.length - 1];
    const folder: GuideChapterTreeNode = {
      key,
      label,
      depth: segments.length - 1,
      children: [],
      chapterCount: 0,
      hasLatest: false,
      hasActive: false,
    };
    nodeByPath.set(key, folder);

    if (segments.length === 1) {
      roots.push(folder);
    } else {
      const parent = ensureFolder(segments.slice(0, -1));
      parent.children.push(folder);
    }
    return folder;
  };

  for (const entry of ordered) {
    const tocEntry = tocByIndex.get(entry.chapterIndex);
    const label = normalizeLabel(tocEntry?.label || entry.chapterTitle) || entry.chapterTitle;
    const fullSegments = [...entry.ancestors, label];
    const pathKey = `folder:${segmentPathKey(fullSegments)}`;
    const existingAtPath = nodeByPath.get(pathKey);

    if (existingAtPath && !existingAtPath.chapter) {
      // A previously created ancestor folder actually corresponds to this guided chapter.
      existingAtPath.chapter = entry;
      existingAtPath.label = entry.chapterTitle;
      continue;
    }

    const chapterNode: GuideChapterTreeNode = {
      key: existingAtPath ? `ch-${entry.chapterIndex}` : pathKey,
      label: entry.chapterTitle,
      depth: entry.ancestors.length,
      chapter: entry,
      children: [],
      chapterCount: 1,
      hasLatest: entry.hasLatest,
      hasActive: entry.passes.some((pass) => pass.run.id === activeRunId),
    };

    if (!existingAtPath) {
      nodeByPath.set(pathKey, chapterNode);
    }

    if (entry.ancestors.length === 0) {
      roots.push(chapterNode);
    } else {
      const parent = ensureFolder(entry.ancestors);
      parent.children.push(chapterNode);
    }
  }

  const compacted = compactPureFolders(roots, 0);
  for (const root of compacted) {
    recomputeStats(root, activeRunId);
  }

  const collapsibleKeys: string[] = [];
  const activeBranchKeys: string[] = [];
  const seenActiveKeys = new Set<string>();
  const flatChapters: GuideChapterEntry[] = [];

  const collectMeta = (
    nodes: readonly GuideChapterTreeNode[],
    ancestorKeys: readonly string[],
  ) => {
    for (const node of nodes) {
      const isCollapsible = node.children.length > 0;
      if (isCollapsible) collapsibleKeys.push(node.key);
      if (node.chapter) {
        flatChapters.push(node.chapter);
        if (node.chapter.passes.some((pass) => pass.run.id === activeRunId)) {
          for (const ancKey of ancestorKeys) {
            if (!seenActiveKeys.has(ancKey)) {
              seenActiveKeys.add(ancKey);
              activeBranchKeys.push(ancKey);
            }
          }
          // If the active chapter itself has guided sub-chapters, expand it too.
          if (isCollapsible && !seenActiveKeys.has(node.key)) {
            seenActiveKeys.add(node.key);
            activeBranchKeys.push(node.key);
          }
        }
      }
      if (node.children.length > 0) {
        collectMeta(node.children, [...ancestorKeys, node.key]);
      }
    }
  };
  collectMeta(compacted, []);

  return {
    nodes: compacted,
    chapters: flatChapters,
    hasHierarchy: collapsibleKeys.length > 0,
    collapsibleKeys,
    activeBranchKeys,
    ancestorsByChapter,
  };
}
