import * as vscode from 'vscode';

/**
 * Storage keys for global state.
 */
const STATE_KEYS = {
  PINNED_CHATS: 'pinnedChats',
  CHAT_TAGS: 'chatTags',
  LAST_VIEWED_CHAT: 'lastViewedChat',
} as const;

/**
 * Manages persistent state for Déjà Claude using VS Code's globalState.
 * Persists across VS Code restarts.
 */
export class StateManager {
  constructor(private context: vscode.ExtensionContext) {}

  /**
   * Get the list of pinned chat IDs.
   */
  getPinnedIds(): string[] {
    return this.context.globalState.get<string[]>(STATE_KEYS.PINNED_CHATS, []);
  }

  /**
   * Check if a chat is pinned.
   */
  isPinned(chatId: string): boolean {
    return this.getPinnedIds().includes(chatId);
  }

  /**
   * Toggle pin state for a chat.
   * Returns true if now pinned, false if unpinned.
   */
  async togglePin(chatId: string): Promise<boolean> {
    const pinned = this.getPinnedIds();
    const isCurrentlyPinned = pinned.includes(chatId);

    if (isCurrentlyPinned) {
      // Unpin
      const newPinned = pinned.filter(id => id !== chatId);
      await this.context.globalState.update(STATE_KEYS.PINNED_CHATS, newPinned);
      return false;
    } else {
      // Pin
      const newPinned = [...pinned, chatId];
      await this.context.globalState.update(STATE_KEYS.PINNED_CHATS, newPinned);
      return true;
    }
  }

  /**
   * Get tags for a specific chat.
   */
  getTags(chatId: string): string[] {
    const allTags = this.context.globalState.get<Record<string, string[]>>(STATE_KEYS.CHAT_TAGS, {});
    return allTags[chatId] || [];
  }

  /**
   * Set tags for a specific chat.
   */
  async setTags(chatId: string, tags: string[]): Promise<void> {
    const allTags = this.context.globalState.get<Record<string, string[]>>(STATE_KEYS.CHAT_TAGS, {});
    allTags[chatId] = tags;
    await this.context.globalState.update(STATE_KEYS.CHAT_TAGS, allTags);
  }

  /**
   * Add a tag to a chat (no duplicates).
   */
  async addTag(chatId: string, tag: string): Promise<void> {
    const tags = this.getTags(chatId);
    if (!tags.includes(tag)) {
      await this.setTags(chatId, [...tags, tag]);
    }
  }

  /**
   * Remove a tag from a chat.
   */
  async removeTag(chatId: string, tag: string): Promise<void> {
    const tags = this.getTags(chatId);
    await this.setTags(chatId, tags.filter(t => t !== tag));
  }

  /**
   * Get the last viewed chat ID.
   */
  getLastViewedChat(): string | undefined {
    return this.context.globalState.get<string>(STATE_KEYS.LAST_VIEWED_CHAT);
  }

  /**
   * Set the last viewed chat ID.
   */
  async setLastViewedChat(chatId: string): Promise<void> {
    await this.context.globalState.update(STATE_KEYS.LAST_VIEWED_CHAT, chatId);
  }

  /**
   * Clear the last viewed chat ID.
   */
  async clearLastViewedChat(): Promise<void> {
    await this.context.globalState.update(STATE_KEYS.LAST_VIEWED_CHAT, undefined);
  }

  /**
   * Get all tags across all chats (for autocomplete/tag cloud).
   */
  getAllTags(): string[] {
    const allTags = this.context.globalState.get<Record<string, string[]>>(STATE_KEYS.CHAT_TAGS, {});
    const tagSet = new Set<string>();
    for (const tags of Object.values(allTags)) {
      for (const tag of tags) {
        tagSet.add(tag);
      }
    }
    return Array.from(tagSet).sort();
  }
}
