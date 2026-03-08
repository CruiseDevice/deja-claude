import * as vscode from 'vscode';
import { Chat, loadAllChats, getRelativeTime } from './chatIndexer';
import Fuse from 'fuse.js';

/**
 * Search filters for narrowing results.
 */
export interface SearchFilters {
  dateFrom?: Date;
  dateTo?: Date;
  tags?: string[];
  hasCode?: boolean;
  project?: string;
}

/**
 * A searchable item in the chat index.
 * Can be either a chat (summary + project) or a specific message within a chat.
 */
interface SearchableItem {
  chat: Chat;
  type: 'chat' | 'message';
  label: string;
  detail: string;
  messageIndex?: number; // For message-level items
}

/**
 * QuickPick item wrapper for display.
 */
interface ChatQuickPickItem extends vscode.QuickPickItem {
  chat: Chat;
}

/**
 * Check if a chat contains code blocks.
 */
function chatHasCode(chat: Chat): boolean {
  for (const msg of chat.messages) {
    if (msg.content.includes('```')) {
      return true;
    }
  }
  return false;
}

/**
 * Apply filters to a list of chats.
 */
function filterChats(chats: Chat[], filters: SearchFilters, stateManager?: { getTags: (id: string) => string[] }): Chat[] {
  return chats.filter(chat => {
    // Date range filter
    if (filters.dateFrom && chat.updatedAt < filters.dateFrom) {
      return false;
    }
    if (filters.dateTo && chat.updatedAt > filters.dateTo) {
      return false;
    }

    // Project filter
    if (filters.project && chat.projectLabel !== filters.project) {
      return false;
    }

    // Has code filter
    if (filters.hasCode && !chatHasCode(chat)) {
      return false;
    }

    // Tags filter - if tags array exists but is empty, match any tag
    if (filters.tags) {
      const chatTags = stateManager?.getTags(chat.id) || [];
      if (filters.tags.length === 0) {
        // Empty array means "has any tag"
        if (chatTags.length === 0) {
          return false;
        }
      } else {
        // Non-empty array means "has these specific tags"
        if (!filters.tags.some(tag => chatTags.includes(tag))) {
          return false;
        }
      }
    }

    return true;
  });
}

/**
 * Highlight matched text in a string by wrapping with ** for bold.
 */
function highlightMatch(text: string, query: string): string {
  if (!query.trim()) {
    return text;
  }

  const regex = new RegExp(`(${query.split('').join('|')})`, 'gi');
  return text.replace(regex, '**$1**');
}

/**
 * Open the fuzzy search QuickPick and return the selected chat.
 * Supports optional filters for date range, tags, has code, and project.
 */
export async function searchChats(filters?: SearchFilters, stateManager?: { getTags: (id: string) => string[] }): Promise<Chat | undefined> {
  let chats = loadAllChats();

  if (chats.length === 0) {
    vscode.window.showInformationMessage(
      'Déjà Claude: No chats found. Start a conversation with Claude Code first!',
      'OK'
    );
    return undefined;
  }

  // Apply filters if provided
  if (filters) {
    chats = filterChats(chats, filters, stateManager);
  }

  if (chats.length === 0) {
    // Show helpful message based on active filter
    let message = 'Déjà Claude: No chats match your criteria.';
    if (filters) {
      if (filters.dateFrom) {
        message = 'Déjà Claude: No chats found in the selected time period.';
      } else if (filters.tags && filters.tags.length === 0) {
        message = 'Déjà Claude: No tagged chats found. Add tags to chats first!';
      } else if (filters.hasCode) {
        message = 'Déjà Claude: No chats containing code found.';
      }
    }
    vscode.window.showInformationMessage(message, 'OK');
    return undefined;
  }

  // Build the search index
  const searchIndex = buildSearchIndex(chats);
  const fuse = new Fuse(searchIndex, {
    keys: ['label', 'detail'],
    threshold: 0.4,
    includeScore: true,
  });

  // Create QuickPick with search functionality
  const quickPick = vscode.window.createQuickPick<ChatQuickPickItem>();
  quickPick.placeholder = `Search ${chats.length} chats... (type to filter)`;
  quickPick.matchOnDescription = true;
  quickPick.matchOnDetail = true;
  quickPick.canSelectMany = false;

  // Track all items for filtering
  let allItems: ChatQuickPickItem[] = buildQuickPickItems(chats);
  quickPick.items = allItems;

  // Show the QuickPick
  quickPick.show();

  // Handle search input
  const searchPromise = new Promise<Chat | undefined>((resolve) => {
    let accepted = false;

    quickPick.onDidChangeValue((value) => {
      if (!value.trim()) {
        quickPick.items = allItems;
        return;
      }

      // Perform fuzzy search
      const results = fuse.search(value);
      const matchedChats = new Set<Chat>();

      // Collect all unique chats from results
      for (const result of results) {
        matchedChats.add(result.item.chat);
      }

      // Build items from matched chats with highlighting
      quickPick.items = Array.from(matchedChats).map((chat) => ({
        label: highlightMatch(chat.summary, value),
        description: chat.projectLabel,
        detail: `${chat.messages.length} messages · ${getRelativeTime(chat.updatedAt)}`,
        chat,
      }));
    });

    quickPick.onDidAccept(() => {
      const selected = quickPick.selectedItems[0];
      if (selected) {
        accepted = true;
        resolve(selected.chat);
      }
      quickPick.hide();
    });

    quickPick.onDidHide(() => {
      if (!accepted) {
        resolve(undefined);
      }
    });
  });

  return searchPromise;
}

/**
 * Build a flat search index from all chats.
 * Creates items for:
 * 1. Each chat (by summary + project name)
 * 2. Each user message (for deep search inside conversations)
 */
function buildSearchIndex(chats: Chat[]): SearchableItem[] {
  const items: SearchableItem[] = [];

  for (const chat of chats) {
    // Add the chat itself (searchable by summary)
    items.push({
      chat,
      type: 'chat',
      label: chat.summary,
      detail: chat.projectLabel,
    });

    // Add each user message for deep search
    for (let i = 0; i < chat.messages.length; i++) {
      const msg = chat.messages[i];
      if (msg.role === 'user' && msg.content.trim()) {
        // Use first 60 chars as label
        const preview = msg.content
          .replace(/\n/g, ' ')
          .trim()
          .slice(0, 60)
          .padEnd(60, '…');

        items.push({
          chat,
          type: 'message',
          label: preview,
          detail: `${chat.projectLabel} · message`,
          messageIndex: i,
        });
      }
    }
  }

  return items;
}

/**
 * Build QuickPick items from chats for initial display.
 */
function buildQuickPickItems(chats: Chat[]): ChatQuickPickItem[] {
  return chats.map((chat) => ({
    label: chat.summary,
    description: chat.projectLabel,
    detail: `${chat.messages.length} messages · ${getRelativeTime(chat.updatedAt)}`,
    chat,
  }));
}
