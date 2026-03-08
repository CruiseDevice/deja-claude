import * as vscode from 'vscode';
import { Chat, loadAllChats, getRelativeTime } from './chatIndexer';
import { StateManager } from './stateManager';

/**
 * Tree item types for our sidebar.
 */
type TreeItemType = 'pinned-section' | 'project' | 'chat' | 'empty-state';

/**
 * Tree items in the Déjà Claude sidebar.
 * Can represent a pinned section, project node, or chat node.
 */
export class ChatTreeItem extends vscode.TreeItem {
  constructor(
    public readonly type: TreeItemType,
    public readonly chat?: Chat,
    public readonly projectLabel?: string,
    public readonly chatCount?: number,
    public readonly pinned?: boolean,
    public readonly tags?: string[]
  ) {
    // Calculate label based on type (no emoji in labels - use icons instead)
    const itemLabel = (() => {
      if (type === 'pinned-section') {
        return 'Pinned';
      }
      if (type === 'empty-state') {
        return 'No chats found';
      }
      if (type === 'project') {
        const label = projectLabel || 'Unknown';
        const count = chatCount ?? 0;
        return `${label} (${count})`;
      }
      // Chat node
      return chat?.summary || 'Untitled Chat';
    })();

    const collapsibleState = (() => {
      if (type === 'pinned-section' || type === 'project') {
        return vscode.TreeItemCollapsibleState.Collapsed;
      }
      return vscode.TreeItemCollapsibleState.None;
    })();

    super(itemLabel, collapsibleState);

    // Set icon based on type
    this.iconPath = this.getIcon();

    // Set context value for conditional menus
    this.contextValue = type === 'chat' ? 'chatNode' : 'projectNode';

    // Set description and tooltip for chat nodes
    if (type === 'chat' && chat) {
      const timeStr = getRelativeTime(chat.updatedAt);
      const tagsStr = tags && tags.length > 0 ? ` · 🏷️ ${tags.join(', ')}` : '';
      this.description = `${chat.messages.length} msgs · ${timeStr}${tagsStr}`;
      this.tooltip = this.buildTooltip(chat, pinned, tags);
      this.command = {
        command: 'dejaClaude.openChat',
        title: 'Open Chat',
        arguments: [chat],
      };
    }

    // Set tooltip for project nodes
    if (type === 'project' && chatCount) {
      this.tooltip = `${chatCount} chat${chatCount !== 1 ? 's' : ''} in ${projectLabel || 'this project'}`;
    }
  }

  private getIcon(): vscode.ThemeIcon {
    switch (this.type) {
      case 'pinned-section':
        return new vscode.ThemeIcon('star-full');
      case 'empty-state':
        return new vscode.ThemeIcon('info', new vscode.ThemeColor('descriptionForeground'));
      case 'project':
        return new vscode.ThemeIcon('folder');
      case 'chat':
        if (this.pinned) {
          return new vscode.ThemeIcon('star-full', new vscode.ThemeColor('textLink.foreground'));
        }
        return new vscode.ThemeIcon('comment-discussion');
      default:
        return new vscode.ThemeIcon('circle-outline');
    }
  }

  private buildTooltip(chat: Chat, pinned?: boolean, tags?: string[]): vscode.MarkdownString {
    const md = new vscode.MarkdownString();

    // Title with project and date
    md.appendMarkdown(`**${this.escapeHtml(chat.summary)}**\n\n`);

    // Metadata
    md.appendMarkdown(`📁 ${chat.projectLabel} · 📅 ${chat.updatedAt.toLocaleString()}\n\n`);

    // Message preview (first user message, truncated)
    const firstUserMsg = chat.messages.find(m => m.role === 'user');
    if (firstUserMsg) {
      const preview = firstUserMsg.content
        .replace(/\n/g, ' ')
        .trim()
        .slice(0, 100)
        + (firstUserMsg.content.length > 100 ? '...' : '');
      md.appendMarkdown(`*${this.escapeHtml(preview)}*\n\n`);
    }

    // Status badges
    const badges: string[] = [];
    badges.push(`${chat.messages.length} messages`);
    if (pinned) badges.push('⭐ Pinned');
    if (tags && tags.length > 0) badges.push(`🏷️ ${tags.join(', ')}`);

    md.appendMarkdown(badges.join(' · '));

    md.isTrusted = true;
    return md;
  }

  private escapeHtml(text: string): string {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }
}

/**
 * Tree data provider for the Déjà Claude sidebar.
 */
export class ChatTreeProvider implements vscode.TreeDataProvider<ChatTreeItem> {
  private _onDidChangeTreeData = new vscode.EventEmitter<ChatTreeItem | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private chats: Chat[] = [];
  private stateManager: StateManager | undefined;
  private flatMode: boolean = false; // Phase 4: Flat mode for single-project view

  constructor(stateManager?: StateManager) {
    this.stateManager = stateManager;
    this.loadChats();
  }

  /**
   * Set the state manager (for dependency injection).
   */
  public setStateManager(stateManager: StateManager): void {
    this.stateManager = stateManager;
    this.refresh();
  }

  /**
   * Reload all chats from disk.
   */
  public loadChats(): void {
    this.chats = loadAllChats();
  }

  /**
   * Set chats from an external source (for Phase 3: project-specific loading).
   */
  public setChats(chats: Chat[]): void {
    this.chats = chats;
    this._onDidChangeTreeData.fire();
  }

  /**
   * Set flat mode (Phase 4): when true, shows flat chat list; when false, groups by project.
   */
  public setFlatMode(flat: boolean): void {
    this.flatMode = flat;
    this._onDidChangeTreeData.fire();
  }

  /**
   * Refresh the tree view display without reloading from disk.
   * The actual chat data is managed externally via setChats().
   */
  public refresh(): void {
    // Don't call loadAllChats() here - that would load all projects!
    // Just refresh the display with current chats.
    this._onDidChangeTreeData.fire();
  }

  /**
   * Reload all chats from disk (only for non-project-specific mode).
   * NOTE: This is NOT used in project-specific mode.
   */
  public reloadAllChats(): void {
    this.loadChats();
    this._onDidChangeTreeData.fire();
  }

  /**
   * Get tree item for display.
   */
  public getTreeItem(element: ChatTreeItem): vscode.TreeItem {
    return element;
  }

  /**
   * Get children for a given element (or root if no element).
   */
  public getChildren(element?: ChatTreeItem): Thenable<ChatTreeItem[]> {
    // If no element, return root level (pinned section + project nodes)
    if (!element) {
      return Promise.resolve(this.getRootNodes());
    }

    // Empty state has no children
    if (element.type === 'empty-state') {
      return Promise.resolve([]);
    }

    // If element is the pinned section, return pinned chats
    if (element.type === 'pinned-section') {
      return Promise.resolve(this.getPinnedChats());
    }

    // If element is a project node, return its chat nodes
    if (element.type === 'project') {
      return Promise.resolve(this.getChatNodesForProject(element.projectLabel!));
    }

    // Chat nodes have no children
    return Promise.resolve([]);
  }

  /**
   * Get root level nodes: pinned section (if any pinned) + project nodes or flat chat list.
   */
  private getRootNodes(): ChatTreeItem[] {
    const nodes: ChatTreeItem[] = [];

    // Show empty state if no chats
    if (this.chats.length === 0) {
      nodes.push(new ChatTreeItem('empty-state'));
      return nodes;
    }

    // Phase 4: In flat mode, return all chats directly (no grouping)
    if (this.flatMode) {
      // Add pinned section first if there are pinned chats
      if (this.stateManager && this.stateManager.getPinnedIds().length > 0) {
        nodes.push(new ChatTreeItem('pinned-section'));
      }
      // Add all chat nodes (flat list)
      nodes.push(...this.getAllChatNodes());
      return nodes;
    }

    // Grouped mode: pinned section + project nodes
    // Add pinned section if there are pinned chats
    if (this.stateManager && this.stateManager.getPinnedIds().length > 0) {
      nodes.push(new ChatTreeItem('pinned-section'));
    }

    // Add project nodes
    nodes.push(...this.getProjectNodes());

    return nodes;
  }

  /**
   * Get all chat nodes (Phase 4: for flat mode).
   */
  private getAllChatNodes(): ChatTreeItem[] {
    return this.chats.map(chat => {
      const pinned = this.stateManager?.isPinned(chat.id) ?? false;
      const tags = this.stateManager?.getTags(chat.id) ?? [];
      return new ChatTreeItem('chat', chat, undefined, undefined, pinned, tags);
    });
  }

  /**
   * Get all pinned chat nodes.
   */
  private getPinnedChats(): ChatTreeItem[] {
    if (!this.stateManager) {
      return [];
    }

    const pinnedIds = this.stateManager.getPinnedIds();
    const pinnedChats = this.chats.filter(c => pinnedIds.includes(c.id));

    return pinnedChats.map(chat => {
      const tags = this.stateManager!.getTags(chat.id);
      return new ChatTreeItem('chat', chat, undefined, undefined, true, tags);
    });
  }

  /**
   * Get all project nodes (grouped by project label).
   */
  private getProjectNodes(): ChatTreeItem[] {
    const byProject = new Map<string, Chat[]>();

    for (const chat of this.chats) {
      const label = chat.projectLabel || 'Unknown';
      if (!byProject.has(label)) {
        byProject.set(label, []);
      }
      byProject.get(label)!.push(chat);
    }

    // Sort by chat count descending
    const sortedProjects = Array.from(byProject.entries())
      .sort((a, b) => b[1].length - a[1].length);

    return sortedProjects.map(([label, chats]) => {
      return new ChatTreeItem('project', undefined, label, chats.length);
    });
  }

  /**
   * Get all chat nodes for a specific project.
   */
  private getChatNodesForProject(projectLabel: string): ChatTreeItem[] {
    const projectChats = this.chats.filter(c => c.projectLabel === projectLabel);
    // Sort by updated time descending (already sorted from loadAllChats)
    return projectChats.map(chat => {
      const pinned = this.stateManager?.isPinned(chat.id) ?? false;
      const tags = this.stateManager?.getTags(chat.id) ?? [];
      return new ChatTreeItem('chat', chat, undefined, undefined, pinned, tags);
    });
  }
}
