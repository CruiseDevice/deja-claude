import * as vscode from 'vscode';
import { Chat, getRelativeTime } from './chatIndexer';
import { marked } from 'marked';
import { StateManager } from './stateManager';
import { exportChatToFile } from './exportUtils';

/**
 * Active chat viewer panels, keyed by chat ID.
 * Allows reusing an existing panel instead of opening duplicates.
 */
const activePanels = new Map<string, vscode.WebviewPanel>();

/**
 * Open a chat in a webview panel.
 * Reuses existing panel if already open for this chat.
 */
export function openChatViewer(
  chat: Chat,
  context: vscode.ExtensionContext,
  stateManager?: StateManager
): vscode.WebviewPanel {
  // Save last viewed chat
  if (stateManager) {
    stateManager.setLastViewedChat(chat.id);
  }

  // Check if panel already exists for this chat
  const existingPanel = activePanels.get(chat.id);
  if (existingPanel) {
    existingPanel.reveal(undefined, true);
    return existingPanel;
  }

  // Create new panel with a descriptive title
  const title = chat.summary.length > 50
    ? chat.summary.slice(0, 47) + '...'
    : chat.summary;

  const panel = vscode.window.createWebviewPanel(
    'dejaClaudeChatViewer',
    title || 'Chat',
    vscode.ViewColumn.Beside,
    {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [
        vscode.Uri.joinPath(context.extensionUri, 'media')
      ]
    }
  );

  // Store panel for reuse
  activePanels.set(chat.id, panel);

  // Handle panel disposal
  panel.onDidDispose(() => {
    activePanels.delete(chat.id);
  });

  // Check if chat is pinned
  const isPinned = stateManager?.isPinned(chat.id) ?? false;

  // Render initial content
  updateWebviewHTML(panel, chat, context, isPinned);

  // Handle messages from webview
  panel.webview.onDidReceiveMessage(
    async (message) => {
      switch (message.type) {
        case 'copy':
          await vscode.env.clipboard.writeText(message.content);
          // Silent - inline feedback in button is enough
          break;
        case 'copyMessage':
          await vscode.env.clipboard.writeText(message.content);
          // Silent - inline feedback in button is enough
          break;
        case 'pin':
          if (stateManager) {
            const nowPinned = await stateManager.togglePin(chat.id);
            // Use status bar instead of notification for less disruption
            vscode.window.setStatusBarMessage(
              nowPinned ? '⭐ Chat pinned' : 'Chat unpinned',
              2000
            );
            // Update the pin button state
            panel.webview.postMessage({ type: 'pinStateChanged', pinned: nowPinned });
          }
          break;
        case 'export':
          await exportChatToFile(chat, stateManager);
          vscode.window.setStatusBarMessage('✓ Chat exported', 2000);
          break;
      }
    },
    undefined,
    context.subscriptions
  );

  return panel;
}

/**
 * Update the webview HTML content.
 */
function updateWebviewHTML(
  panel: vscode.WebviewPanel,
  chat: Chat,
  context: vscode.ExtensionContext,
  isPinned: boolean = false
): void {
  panel.webview.html = getChatHtml(chat, panel.webview, context, isPinned);
}

/**
 * Escape HTML special characters.
 */
function escapeHtml(text: string): string {
  const map: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;'
  };
  return text.replace(/[&<>"']/g, (m) => map[m]);
}

/**
 * Convert message content to HTML.
 * User messages are plain text, assistant messages are rendered as markdown.
 */
function renderMessageContent(message: { role: string; content: string }): string {
  if (message.role === 'user') {
    return `<div class="message-text">${escapeHtml(message.content)}</div>`;
  }

  // Assistant messages - render markdown
  const html = marked.parse(message.content) as string;
  return `<div class="message-text message-markdown">${html}</div>`;
}

/**
 * Generate the HTML for the chat viewer webview.
 */
function getChatHtml(
  chat: Chat,
  webview: vscode.Webview,
  context: vscode.ExtensionContext,
  isPinned: boolean = false
): string {
  // Get URIs for local resources
  const cssUri = webview.asWebviewUri(
    vscode.Uri.joinPath(context.extensionUri, 'media', 'webview.css')
  );

  // Get user configuration
  const config = vscode.workspace.getConfiguration('dejaClaude');
  const messageDensity = config.get<string>('messageDensity', 'comfortable');

  // Build messages HTML
  const messagesHtml = chat.messages
    .map((msg, index) => {
      const roleClass = msg.role === 'user' ? 'user' : 'assistant';
      const roleLabel = msg.role === 'user' ? 'You' : 'Claude';
      const time = msg.timestamp
        ? new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : '';

      return `
        <div class="message ${roleClass}" data-index="${index}">
          <div class="message-header">
            <span class="message-role">${roleLabel}</span>
            <span class="message-time">${time}</span>
          </div>
          ${renderMessageContent(msg)}
          <div class="message-actions">
            <button class="action-link-btn copy-btn"
                    data-index="${index}"
                    title="Copy message">
              📋
            </button>
            <button class="action-link-btn copy-cite-btn"
                    data-index="${index}"
                    title="Copy with citation">
              💬
            </button>
            <button class="action-link-btn share-btn"
                    data-index="${index}"
                    title="Copy share link">
              🔗
            </button>
          </div>
        </div>
      `;
    })
    .join('\n');

  // Header info
  const dateStr = chat.updatedAt.toLocaleDateString();
  const msgCount = chat.messages.length;
  const projectLabel = escapeHtml(chat.projectLabel);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy"
        content="default-src 'none';
                style-src ${webview.cspSource} 'unsafe-inline';
                script-src ${webview.cspSource};">
  <link rel="stylesheet" href="${cssUri}">
  <style>
    /* Inline styles that use VS Code variables */
    body {
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      --deja-claude-density: ${messageDensity};
    }
  </style>
</head>
<body class="density-${messageDensity}">
  <div class="container">
    <header class="chat-header">
      <div class="header-title">
        <h1>${escapeHtml(chat.summary)}</h1>
      </div>
      <div class="header-meta">
        <span class="meta-project" title="Project">${projectLabel}</span>
        <span class="meta-date" title="Date">${dateStr}</span>
        <span class="meta-count" title="Message count">${msgCount} messages</span>
      </div>
      <div class="header-actions">
        <button class="action-btn ${isPinned ? 'pinned' : ''}" id="pinBtn" title="${isPinned ? 'Unpin chat' : 'Pin chat'}">
          <span class="icon-star">★</span> <span id="pinText">${isPinned ? 'Pinned' : 'Pin'}</span>
        </button>
        <button class="action-btn" id="exportBtn" title="Export as markdown">
          <span class="icon-export">↓</span> Export
        </button>
      </div>
    </header>

    <main class="messages-container">
      ${messagesHtml}
    </main>
  </div>

  <script>
    (function() {
      const vscode = acquireVsCodeApi();
      const projectLabel = ${JSON.stringify(chat.projectLabel)};

      // Copy button handlers for messages
      document.querySelectorAll('.copy-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
          const index = e.currentTarget.dataset.index;
          const messageEl = e.currentTarget.closest('.message');
          const content = messageEl.querySelector('.message-text').textContent;
          navigator.clipboard.writeText(content).then(() => {
            e.currentTarget.textContent = '✓';
            setTimeout(() => {
            e.currentTarget.textContent = '📋';
            }, 1500);
          });
        });
      });

      // Copy with citation button handlers
      document.querySelectorAll('.copy-cite-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
          const index = e.currentTarget.dataset.index;
          const messageEl = e.currentTarget.closest('.message');
          const content = messageEl.querySelector('.message-text').textContent;
          const role = messageEl.querySelector('.message-role')?.textContent || 'Unknown';
          const time = messageEl.querySelector('.message-time')?.textContent || '';

          // Build citation
          const citation = role + ' · ' + time + '\\n' + content;
          navigator.clipboard.writeText(citation).then(() => {
            e.currentTarget.textContent = '✓';
            setTimeout(() => {
            e.currentTarget.textContent = '💬';
            }, 1500);
          });
        });
      });

      // Share link button handlers
      document.querySelectorAll('.share-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
          const index = e.currentTarget.dataset.index;
          const shareUrl = projectLabel + '/msg/' + index;
          navigator.clipboard.writeText(shareUrl).then(() => {
            e.currentTarget.textContent = '✓';
            setTimeout(() => {
            e.currentTarget.textContent = '🔗';
            }, 1500);
          });
        });
      });

      // Pin button
      document.getElementById('pinBtn')?.addEventListener('click', () => {
        vscode.postMessage({ type: 'pin' });
      });

      // Export button
      document.getElementById('exportBtn')?.addEventListener('click', () => {
        vscode.postMessage({ type: 'export' });
      });

      // Handle messages from extension
      window.addEventListener('message', (event) => {
        const message = event.data;
        if (message.type === 'pinStateChanged') {
          const btn = document.getElementById('pinBtn');
          const text = document.getElementById('pinText');
          if (btn && text) {
            if (message.pinned) {
              btn.classList.add('pinned');
              btn.title = 'Unpin chat';
              text.textContent = 'Pinned';
            } else {
              btn.classList.remove('pinned');
              btn.title = 'Pin chat';
              text.textContent = 'Pin';
            }
          }
        }
      });
    })();
  </script>
</body>
</html>`;
}

/**
 * Update an existing panel with new chat content.
 */
export function updateChatViewer(
  chatId: string,
  chat: Chat,
  context: vscode.ExtensionContext
): void {
  const panel = activePanels.get(chatId);
  if (panel) {
    updateWebviewHTML(panel, chat, context);
  }
}
