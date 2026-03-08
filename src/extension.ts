import * as vscode from 'vscode';
import { Chat, loadProjectChats, watchForChanges, pathToProjectHash } from './chatIndexer';
import { ChatTreeProvider } from './chatTreeProvider';
import { openChatViewer } from './chatViewer';
import { searchChats, SearchFilters } from './searchProvider';
import { StateManager } from './stateManager';
import { exportChatToFile } from './exportUtils';

// Update interval for relative timestamps (1 minute)
const TIMESTAMP_UPDATE_INTERVAL = 60 * 1000;

// Extension state
interface ExtensionState {
  currentWorkspacePath: string | undefined;
  currentProjectHash: string | undefined;
  currentProjectLabel: string | undefined;
}

export function activate(context: vscode.ExtensionContext) {
  console.log('Déjà Claude is now active!');

  // Create output channel for debugging
  const outputChannel = vscode.window.createOutputChannel('Déjà Claude');
  context.subscriptions.push(outputChannel);

  // ========== Workspace Detection ==========
  // Detect and store current workspace folder
  const state: ExtensionState = {
    currentWorkspacePath: undefined,
    currentProjectHash: undefined,
    currentProjectLabel: undefined,
  };

  if (vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length > 0) {
    // Use first workspace folder (handles multi-root workspaces)
    const firstWorkspace = vscode.workspace.workspaceFolders[0];
    state.currentWorkspacePath = firstWorkspace.uri.fsPath;
    state.currentProjectHash = pathToProjectHash(state.currentWorkspacePath) ?? undefined;
    state.currentProjectLabel = firstWorkspace.name;

    outputChannel.appendLine(`Workspace detected: ${state.currentWorkspacePath}`);
    outputChannel.appendLine(`Project hash: ${state.currentProjectHash ?? 'NOT FOUND'}`);

    if (state.currentProjectHash) {
      outputChannel.appendLine(`✓ Found matching project directory`);
    } else {
      outputChannel.appendLine(`⚠ No matching project found. You may need to open a chat in this project first.`);
    }

    if (vscode.workspace.workspaceFolders.length > 1) {
      outputChannel.appendLine(`Note: Multi-root workspace (${vscode.workspace.workspaceFolders.length} folders). Using first folder.`);
    }
  } else {
    // No workspace folder open (single file mode)
    outputChannel.appendLine('No workspace folder open (single file mode)');
    vscode.window.showInformationMessage(
      'Déjà Claude: Open a folder to see project-specific chat history',
    );
  }
  // ========== End Workspace Detection ==========

  // Load chats for current project only
  function loadCurrentProjectChats(): Chat[] {
    if (state.currentProjectHash) {
      const projectChats = loadProjectChats(state.currentProjectHash);
      outputChannel.appendLine(`Loaded ${projectChats.length} chats for project: ${state.currentProjectLabel}`);
      return projectChats;
    }

    // No workspace, return empty
    outputChannel.appendLine('No workspace, returning empty chat list');
    return [];
  }

  // Create state manager for persistence
  const stateManager = new StateManager(context);

  // Create tree data provider with state manager
  const treeDataProvider = new ChatTreeProvider(stateManager);
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('dejaClaudeTree', treeDataProvider)
  );

  // Always use flat mode (single project view)
  treeDataProvider.setFlatMode(true);

  // Create status bar item
  const statusBarItem = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    100
  );
  statusBarItem.command = 'dejaClaude.search';
  context.subscriptions.push(statusBarItem);

  // Update status bar with chat count
  function updateStatusBar(chats: Chat[]): void {
    const projectLabel = state.currentProjectLabel ?? 'No Project';
    statusBarItem.text = `$(clock) ${projectLabel} · ${chats.length} chats`;
    statusBarItem.tooltip = 'Déjà Claude: Click to search chats';
    statusBarItem.show();
  }

  // Initial load
  const initialChats = loadCurrentProjectChats();
  treeDataProvider.setChats(initialChats);
  updateStatusBar(initialChats);

  // Show helpful message if no chats found
  if (initialChats.length === 0 && state.currentProjectHash) {
    const projectName = state.currentProjectLabel || 'this project';
    vscode.window.showInformationMessage(
      `Déjà Claude: No chats found for "${projectName}". Start a conversation with Claude Code first!`,
      'OK'
    );
  }

  // Refresh command - reload chats and refresh tree
  const refreshCommand = vscode.commands.registerCommand('dejaClaude.refresh', async () => {
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: 'Déjà Claude: Loading chats...',
        cancellable: false
      },
      async () => {
        const chats = loadCurrentProjectChats();
        treeDataProvider.setChats(chats);
        updateStatusBar(chats);

        if (chats.length === 0) {
          vscode.window.showInformationMessage(
            'Déjà Claude: No chats found for this project. Start a conversation with Claude Code first!'
          );
        } else {
          vscode.window.showInformationMessage(`Déjà Claude: Refreshed ${chats.length} chat${chats.length !== 1 ? 's' : ''}`);
        }
      }
    );
  });

  // Reindex command - alias for refresh with clearer name
  const reindexCommand = vscode.commands.registerCommand('dejaClaude.reindex', async () => {
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: 'Déjà Claude: Reindexing chat history...',
        cancellable: false
      },
      async () => {
        const chats = loadCurrentProjectChats();
        treeDataProvider.setChats(chats);
        updateStatusBar(chats);

        if (chats.length === 0) {
          vscode.window.showInformationMessage('Déjà Claude: No chats found to reindex.');
        } else {
          vscode.window.showInformationMessage(`Déjà Claude: Reindexed ${chats.length} chat${chats.length !== 1 ? 's' : ''}`);
        }
      }
    );
  });

  // Open chat command - opens the chat viewer webview
  const openChatCommand = vscode.commands.registerCommand('dejaClaude.openChat', (chat: Chat) => {
    openChatViewer(chat, context, stateManager);
  });

  // Search command - fuzzy search across all chats
  const searchCommand = vscode.commands.registerCommand('dejaClaude.search', async () => {
    const chat = await searchChats(undefined, stateManager);
    if (chat) {
      openChatViewer(chat, context, stateManager);
    }
  });

  // Quick filter: search chats from last 7 days
  const searchRecentCommand = vscode.commands.registerCommand('dejaClaude.searchRecent', async () => {
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    const filters: SearchFilters = { dateFrom: sevenDaysAgo };
    const chat = await searchChats(filters, stateManager);
    if (chat) {
      openChatViewer(chat, context, stateManager);
    }
  });

  // Quick filter: search chats with tags
  const searchWithTaggedCommand = vscode.commands.registerCommand('dejaClaude.searchTagged', async () => {
    const filters: SearchFilters = { tags: [] }; // Empty array means "has any tag"
    const chat = await searchChats(filters, stateManager);
    if (chat) {
      openChatViewer(chat, context, stateManager);
    }
  });

  // Quick filter: search chats with code
  const searchWithCodeCommand = vscode.commands.registerCommand('dejaClaude.searchWithCode', async () => {
    const filters: SearchFilters = { hasCode: true };
    const chat = await searchChats(filters, stateManager);
    if (chat) {
      openChatViewer(chat, context, stateManager);
    }
  });

  // Toggle pin command
  const togglePinCommand = vscode.commands.registerCommand('dejaClaude.togglePin', async (chat: Chat) => {
    const nowPinned = await stateManager.togglePin(chat.id);
    treeDataProvider.refresh();
    vscode.window.showInformationMessage(
      nowPinned ? '⭐ Chat pinned' : 'Chat unpinned'
    );
  });

  // Tag chat command
  const tagChatCommand = vscode.commands.registerCommand('dejaClaude.tagChat', async (chat: Chat) => {
    const currentTags = stateManager.getTags(chat.id);
    const currentTagsStr = currentTags.join(', ');

    const input = await vscode.window.showInputBox({
      prompt: 'Enter tags for this chat (comma-separated)',
      value: currentTagsStr,
      placeHolder: 'e.g., bug-fix, api, feature-x',
    });

    if (input !== undefined) {
      const tags = input
        .split(',')
        .map(t => t.trim().toLowerCase())
        .filter(t => t.length > 0);

      await stateManager.setTags(chat.id, tags);
      treeDataProvider.refresh();

      if (tags.length > 0) {
        vscode.window.showInformationMessage(`🏷️ Tags saved: ${tags.join(', ')}`);
      } else {
        vscode.window.showInformationMessage('Tags cleared');
      }
    }
  });

  // Export chat command
  const exportChatCommand = vscode.commands.registerCommand('dejaClaude.exportChat', async (chat: Chat) => {
    await exportChatToFile(chat, stateManager);
  });

  context.subscriptions.push(
    refreshCommand,
    reindexCommand,
    openChatCommand,
    searchCommand,
    searchRecentCommand,
    searchWithTaggedCommand,
    searchWithCodeCommand,
    togglePinCommand,
    tagChatCommand,
    exportChatCommand
  );

  // Auto-refresh: watch for file changes
  const watcher = watchForChanges(() => {
    const chats = loadCurrentProjectChats();
    treeDataProvider.setChats(chats);
    updateStatusBar(chats);
  });
  if (watcher) {
    context.subscriptions.push(
      new vscode.Disposable(() => watcher.close())
    );
  }

  // Update timestamps periodically (every minute)
  const timestampUpdater = setInterval(() => {
    treeDataProvider.refresh();
  }, TIMESTAMP_UPDATE_INTERVAL);
  context.subscriptions.push(
    new vscode.Disposable(() => clearInterval(timestampUpdater))
  );

  outputChannel.appendLine('Déjà Claude activated. Tree view registered.');
  outputChannel.appendLine(`Chats loaded: ${initialChats.length}`);
  outputChannel.show(); // Show output panel for development/testing
}

export function deactivate() {}
