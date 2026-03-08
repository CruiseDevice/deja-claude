import * as vscode from 'vscode';
import { Chat, getRelativeTime } from './chatIndexer';
import { StateManager } from './stateManager';

/**
 * Format a timestamp as a readable time string.
 */
function formatTime(timestamp?: string): string {
  if (!timestamp) return '';
  return new Date(timestamp).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit'
  });
}

/**
 * Export a chat as Markdown string.
 */
export function exportAsMarkdown(chat: Chat, stateManager?: StateManager): string {
  const lines: string[] = [];

  // Header
  lines.push(`# ${chat.summary}`);
  lines.push('');

  // Metadata
  const metadata = [
    `**Project:** ${chat.projectLabel}`,
    `**Date:** ${chat.updatedAt.toLocaleDateString()}`,
    `**Messages:** ${chat.messages.length}`,
  ];

  // Add pin and tag info if available
  if (stateManager) {
    if (stateManager.isPinned(chat.id)) {
      metadata.push('**Pinned:** *');
    }
    const tags = stateManager.getTags(chat.id);
    if (tags.length > 0) {
      metadata.push(`**Tags:** ${tags.map(t => `\`${t}\``).join(', ')}`);
    }
  }

  lines.push(metadata.join(' | '));
  lines.push('');
  lines.push('---');
  lines.push('');

  // Messages
  for (const msg of chat.messages) {
    const role = msg.role === 'user' ? 'You' : 'Claude';
    const time = formatTime(msg.timestamp);

    lines.push(`**${role}**${time ? ` | ${time}` : ''}`);
    lines.push('');
    lines.push(msg.content);
    lines.push('');
    lines.push('---');
    lines.push('');
  }

  return lines.join('\n');
}

/**
 * Export a chat as Markdown and save to file.
 */
export async function exportChatToFile(
  chat: Chat,
  stateManager?: StateManager
): Promise<void> {
  const markdown = exportAsMarkdown(chat, stateManager);

  // Generate a safe filename from the summary
  const safeSummary = chat.summary
    .replace(/[^\w\s-]/g, '') // Remove special chars
    .replace(/\s+/g, '-') // Spaces to dashes
    .slice(0, 50); // Max length

  const filename = `${safeSummary}.md`;

  // Show save dialog
  const uri = await vscode.window.showSaveDialog({
    defaultUri: vscode.Uri.file(filename),
    filters: {
      'Markdown': ['md'],
    },
    title: 'Export Chat as Markdown',
  });

  if (!uri) {
    return; // User cancelled
  }

  // Write the file
  try {
    await vscode.workspace.fs.writeFile(uri, Buffer.from(markdown, 'utf-8'));
    vscode.window.showInformationMessage(`Chat exported to ${uri.fsPath}`);
  } catch (error) {
    vscode.window.showErrorMessage(`Failed to export chat: ${error}`);
  }
}

/**
 * Copy a chat as Markdown to clipboard.
 */
export async function copyChatAsMarkdown(
  chat: Chat,
  stateManager?: StateManager
): Promise<void> {
  const markdown = exportAsMarkdown(chat, stateManager);
  await vscode.env.clipboard.writeText(markdown);
  vscode.window.showInformationMessage('Chat copied to clipboard as Markdown');
}

/**
 * Copy a single message to clipboard.
 */
export async function copyMessage(content: string): Promise<void> {
  await vscode.env.clipboard.writeText(content);
  // No notification - this is called frequently from webview
}
