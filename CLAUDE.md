# Déjà Claude

VS Code extension to browse, search, and revisit Claude Code chat history.

> **📋 Current Progress:** See [`DEV_PROGRESS.md`](./DEV_PROGRESS.md) for what's been implemented and what's next.

---

## Overview

Parses Claude Code's JSONL chat files from `~/.claude/projects/` and displays them in a searchable sidebar tree.

---

## Architecture

- **Platform**: macOS only (no Windows compatibility needed)
- **Data source**: `~/.claude/projects/<hash>/conversations/*.jsonl`
- **Project names**: Resolved from `~/.claude/projects.json` (hash → human-readable path)
- **Phased development**: See [`../deja-claude-todo.md`](../deja-claude-todo.md)

---

## File Structure

```
src/
  extension.ts       # Main entry, wires everything together
  chatIndexer.ts     # Parse JSONL files, build Chat[] index
  projectResolver.ts # Hash → human project name
  chatTreeProvider.ts# Sidebar tree view (grouped by project)
  chatViewer.ts      # Webview panel for rendering chat
  searchProvider.ts  # Fuzzy search with fuse.js
  exportUtils.ts     # Markdown export, clipboard
  stateManager.ts    # Pins, tags (globalState wrapper)
media/
  claude-icon.svg    # Activity bar icon
  webview.css        # Styles for chat viewer
```

---

## Data Model

```typescript
interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface Chat {
  id: string;
  projectHash: string;
  projectLabel: string;
  filePath: string;
  messages: ChatMessage[];
  summary: string;       // first user message, max 80 chars
  updatedAt: Date;
  pinned: boolean;
  tags: string[];
}
```

---

## Commands

| Command | ID | What it does |
|---------|-----|--------------|
| Refresh | `dejaClaude.refresh` | Re-scan chat files |
| Search | `dejaClaude.search` | Open fuzzy search QuickPick |
| Toggle Pin | `dejaClaude.togglePin` | Pin/unpin a chat |
| Export | `dejaClaude.exportChat` | Save chat as `.md` |

---

## Key Decisions

- **Keep it simple for v1**: pins only, tags deferred
- **In-memory index**: Load all chats into memory (optimize later if needed)
- **Graceful degradation**: Missing `projects.json` → show hash as-is; malformed JSONL → skip silently
- **Dark theme by default**: Match VS Code's default aesthetic

---

## Current Phase

Track progress in [`../deja-claude-todo.md`](../deja-claude-todo.md).

Phase 0 (Scaffold) ✅ complete. Starting Phase 1 (chatIndexer.ts).
