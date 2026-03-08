import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

/**
 * A single message within a chat.
 * Content is stored as an array of blocks (text, thinking, etc.).
 */
export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string; // Flattened text content from all blocks
  timestamp?: string;
  uuid?: string;
}

/**
 * A chat session containing messages.
 */
export interface Chat {
  id: string; // UUID from the first user message
  projectHash: string; // Directory name (e.g., "-Users-akash-work-github-claude-chats")
  projectLabel: string; // Human-readable project name
  filePath: string; // Absolute path to the JSONL file
  messages: ChatMessage[];
  summary: string; // First user message, truncated
  updatedAt: Date; // File modification time
  pinned: boolean;
  tags: string[];
}

/**
 * Raw JSONL entry structure (partial - only what we need).
 */
interface JsonlEntry {
  type: string;
  uuid?: string;
  timestamp?: string;
  message?: {
    role?: string;
    content?: string | Array<{ type: string; text?: string; thinking?: string }>;
  };
}

/**
 * Resolve the path to Claude's projects directory.
 */
export function getClaudeProjectsPath(): string {
  return path.join(os.homedir(), '.claude', 'projects');
}

/**
 * Convert a project hash (directory name) to a readable label.
 * Example: "-Users-akash-work-github-claude-chats" → "claude-chats"
 */
export function hashToLabel(hash: string): string {
  // Remove leading dash if present
  let cleaned = hash.startsWith('-') ? hash.slice(1) : hash;

  // Replace dashes with slashes to reconstruct path
  const reconstructed = cleaned.replace(/-/g, '/');

  // Extract just the last folder segment
  const segments = reconstructed.split('/').filter(Boolean);
  return segments[segments.length - 1] || hash;
}

/**
 * Convert a workspace path to a project hash (directory name).
 *
 * This function tries multiple strategies to find the matching project:
 * 1. Checks if workspace is a subdirectory of any known project
 * 2. Tries exact hash match
 * 3. Tries with underscores converted to dashes (Claude normalizes _ to -)
 *
 * Handles the case where workspace is a subdirectory, e.g.,
 * workspace: /Users/akash/work/github/claude-chats/deja-claude
 * project: -Users-akash-work-github-claude-chats
 */
export function pathToProjectHash(workspacePath: string): string | undefined {
  const projectsPath = getClaudeProjectsPath();

  if (!fs.existsSync(projectsPath)) {
    return undefined;
  }

  // Get all project directories
  const projectDirs = fs.readdirSync(projectsPath, { withFileTypes: true })
    .filter(dirent => dirent.isDirectory())
    .map(dirent => dirent.name);

  const normalizedWorkspace = path.normalize(workspacePath);

  // Strategy 1: Try each project hash to see if workspace is within it
  for (const projectHash of projectDirs) {
    const possiblePaths = hashToPossiblePaths(projectHash);

    for (const projectPath of possiblePaths) {
      // Check if workspace is within this project path
      if (normalizedWorkspace.startsWith(projectPath + path.sep)) {
        return projectHash;
      }

      // Also check for exact match
      if (normalizedWorkspace === projectPath) {
        return projectHash;
      }
    }
  }

  // Strategy 2: Try exact hash match (workspace path directly encoded)
  const exactHash = workspacePath.replace(/[\/\\]/g, '-');
  const withLeadingDash = exactHash.startsWith('-') ? exactHash : `-${exactHash}`;

  if (projectDirs.includes(withLeadingDash)) {
    return withLeadingDash;
  }

  // Strategy 3: Try with underscores converted to dashes
  // Claude Code normalizes underscores to dashes in project hashes
  const underscoreToDashHash = workspacePath.replace(/[\/\\]/g, '-').replace(/_/g, '-');
  const withLeadingDash2 = underscoreToDashHash.startsWith('-') ? underscoreToDashHash : `-${underscoreToDashHash}`;

  if (projectDirs.includes(withLeadingDash2)) {
    return withLeadingDash2;
  }

  // Strategy 4: Try matching by path segments with underscore/dash flexibility
  // Convert workspace to hash-like format and do a fuzzy match
  const workspaceSegments = normalizedWorkspace.split(path.sep).filter(Boolean);
  for (const projectHash of projectDirs) {
    if (hashMatchesWorkspace(projectHash, workspaceSegments)) {
      return projectHash;
    }
  }

  return undefined;
}

/**
 * Check if a project hash matches workspace path segments.
 * Handles underscore/dash differences and variable dash placement.
 *
 * Example: hash "-Users-akash-work-github-llm-usage-tracker"
 *          workspace "/Users/akash/work/github/llm_usage_tracker"
 *          → Should match because "llm_usage_tracker" ≈ "llm-usage-tracker"
 */
function hashMatchesWorkspace(projectHash: string, workspaceSegments: string[]): boolean {
  // Remove leading dash and split hash by dash
  const hashParts = projectHash.startsWith('-') ? projectHash.slice(1) : projectHash;
  const hashSegments = hashParts.split('-').filter(Boolean);

  // Need hash segments to fit within workspace segments
  if (hashSegments.length > workspaceSegments.length + 5) {
    // Allow some flexibility for folder names with dashes
    return false;
  }

  // Reconstruct hash segments into potential path segments
  // by trying to combine consecutive parts that form a valid workspace segment
  let hashIdx = 0;
  let workIdx = 0;

  while (hashIdx < hashSegments.length && workIdx < workspaceSegments.length) {
    const workspaceSeg = workspaceSegments[workIdx].toLowerCase().replace(/[-_]/g, '');

    // Try to consume one or more hash segments to match this workspace segment
    let combinedHash = '';
    let tempHashIdx = hashIdx;

    while (tempHashIdx < hashSegments.length) {
      const nextPart = hashSegments[tempHashIdx].toLowerCase();
      combinedHash += nextPart;

      if (combinedHash === workspaceSeg) {
        // Match found! Advance both pointers
        hashIdx = tempHashIdx + 1;
        workIdx++;
        break;
      }

      // If combined is already longer than workspace segment, this path won't work
      if (combinedHash.length > workspaceSeg.length) {
        return false;
      }

      tempHashIdx++;
    }

    // If we exhausted hash segments without matching, fail
    if (hashIdx === tempHashIdx && combinedHash !== workspaceSeg) {
      return false;
    }
  }

  // Success if we consumed all workspace segments
  return workIdx === workspaceSegments.length;
}

/**
 * Convert a project hash to possible filesystem paths.
 *
 * Since dashes are used for both path separators AND folder names,
 * we need to try multiple variations.
 *
 * Returns the longest valid path that exists on the filesystem.
 */
function hashToPossiblePaths(hash: string): string[] {
  const results: string[] = [];

  // Remove leading dash
  let cleaned = hash.startsWith('-') ? hash.slice(1) : hash;

  // The parts represent potential path segments
  const parts = cleaned.split('-').filter(Boolean);

  if (parts.length === 0) {
    return results;
  }

  // Try all ways to combine parts with dashes vs path separators
  // For n parts, there are n-1 places where we can choose dash or separator
  function tryCombinations(index: number, currentPath: string): void {
    if (index >= parts.length) {
      // Check if final path exists
      if (fs.existsSync(currentPath)) {
        results.push(currentPath);
      }
      return;
    }

    if (currentPath === '') {
      // First part - always start a new segment from root
      tryCombinations(index + 1, path.sep + parts[index]);
    } else {
      // Option 1: Add as new path segment
      const newPath = path.join(currentPath, parts[index]);
      tryCombinations(index + 1, newPath);

      // Option 2: Append to current segment with dash
      const parentDir = path.dirname(currentPath);
      const currentBase = path.basename(currentPath);
      const dashedPath = path.join(parentDir, currentBase + '-' + parts[index]);
      tryCombinations(index + 1, dashedPath);
    }
  }

  tryCombinations(0, '');

  // Return only the longest path (deepest in directory tree)
  if (results.length === 0) {
    return [];
  }

  const maxLen = Math.max(...results.map(p => p.split(path.sep).length));
  return results.filter(p => p.split(path.sep).length === maxLen);
}

/**
 * Extract text content from a message's content blocks.
 * Content can be either a string (direct content) or an array of blocks (structured content).
 */
function extractContent(content: string | Array<any>): string {
  // Handle string content (common in user messages)
  if (typeof content === 'string') {
    return content;
  }

  // Handle array content (common in assistant messages with thinking, tool results, etc.)
  if (!Array.isArray(content)) {
    return '';
  }

  return content
    .map((block: any) => {
      // Handle text blocks
      if (block.type === 'text' && block.text) {
        return block.text;
      }
      // Handle thinking blocks
      if (block.type === 'thinking' && block.thinking) {
        return block.thinking;
      }
      // Handle tool_result blocks - extract text content
      if (block.type === 'tool_result' && Array.isArray(block.content)) {
        return block.content
          .map((c: any) => c?.text || c?.thinking || '')
          .filter(Boolean)
          .join('\n');
      }
      // Fallback for any block with text or thinking field
      return block.text || block.thinking || '';
    })
    .filter(Boolean)
    .join('\n');
}

/**
 * Parse a single JSONL file and return a Chat object.
 */
function parseChatFile(filePath: string, projectHash: string): Chat | null {
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    const lines = content.split('\n').filter(Boolean);

    const messages: ChatMessage[] = [];
    let firstUserMessage = '';
    let chatId = '';
    let sessionStartTimestamp = '';

    for (const line of lines) {
      try {
        const entry: JsonlEntry = JSON.parse(line);

        // We only care about user and assistant message types
        if (entry.type !== 'user' && entry.type !== 'assistant') {
          continue;
        }

        if (!entry.message?.role) {
          continue;
        }

        const role = entry.message.role === 'user' ? 'user' : 'assistant';
        const textContent = entry.message.content ? extractContent(entry.message.content) : '';

        if (!textContent) {
          continue;
        }

        // Capture first user message for summary
        if (role === 'user' && !firstUserMessage) {
          firstUserMessage = textContent;
        }

        // Capture chat ID from first entry
        if (!chatId && entry.uuid) {
          chatId = entry.uuid;
        }

        if (!sessionStartTimestamp && entry.timestamp) {
          sessionStartTimestamp = entry.timestamp;
        }

        messages.push({
          role,
          content: textContent,
          timestamp: entry.timestamp,
          uuid: entry.uuid,
        });
      } catch {
        // Skip malformed JSONL lines
        continue;
      }
    }

    // Skip files with no valid messages
    if (messages.length === 0) {
      return null;
    }

    // Use file mtime if no timestamp found
    const stats = fs.statSync(filePath);
    const updatedAt = sessionStartTimestamp ? new Date(sessionStartTimestamp) : stats.mtime;

    // Generate summary from first user message (max 80 chars)
    // Add ellipsis only if the message was truncated
    let summary = firstUserMessage
      .replace(/\n/g, ' ')
      .replace(/\s+/g, ' ')  // Collapse multiple spaces
      .trim();

    if (summary.length > 80) {
      summary = summary.slice(0, 77) + '…';
    }

    // Fallback ID if none found
    const id = chatId || path.basename(filePath, '.jsonl');

    return {
      id,
      projectHash,
      projectLabel: hashToLabel(projectHash),
      filePath,
      messages,
      summary,
      updatedAt,
      pinned: false,
      tags: [],
    };
  } catch {
    return null;
  }
}

/**
 * Load chats only for a specific project hash.
 * @param projectHash The project directory hash (e.g., "-Users-akash-work-abbvie-rag")
 * @returns Array of chats for this project, sorted by updatedAt descending
 */
export function loadProjectChats(projectHash: string): Chat[] {
  const projectsPath = getClaudeProjectsPath();

  // Handle missing projects directory
  if (!fs.existsSync(projectsPath)) {
    return [];
  }

  const projectPath = path.join(projectsPath, projectHash);

  // Handle if project directory doesn't exist
  if (!fs.existsSync(projectPath) || !fs.statSync(projectPath).isDirectory()) {
    return [];
  }

  const chats: Chat[] = [];

  // Find all .jsonl files in this project directory (including subdirectories)
  const findJsonlFiles = (dir: string): string[] => {
    const files: string[] = [];
    const entries = fs.readdirSync(dir, { withFileTypes: true });

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        files.push(...findJsonlFiles(fullPath));
      } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
        files.push(fullPath);
      }
    }

    return files;
  };

  const jsonlFiles = findJsonlFiles(projectPath);

  for (const filePath of jsonlFiles) {
    const chat = parseChatFile(filePath, projectHash);
    if (chat) {
      chats.push(chat);
    }
  }

  // Sort by updatedAt descending (newest first)
  return chats.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
}

/**
 * Load all chats from ~/.claude/projects/.
 */
export function loadAllChats(): Chat[] {
  const projectsPath = getClaudeProjectsPath();

  // Handle missing projects directory
  if (!fs.existsSync(projectsPath)) {
    return [];
  }

  const chats: Chat[] = [];

  // Walk through each project directory
  const projectDirs = fs.readdirSync(projectsPath, { withFileTypes: true })
    .filter(dirent => dirent.isDirectory())
    .map(dirent => dirent.name);

  for (const projectHash of projectDirs) {
    const projectPath = path.join(projectsPath, projectHash);

    // Skip if not a directory
    if (!fs.statSync(projectPath).isDirectory()) {
      continue;
    }

    // Find all .jsonl files in this project directory (including subdirectories)
    const findJsonlFiles = (dir: string): string[] => {
      const files: string[] = [];
      const entries = fs.readdirSync(dir, { withFileTypes: true });

      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          files.push(...findJsonlFiles(fullPath));
        } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
          files.push(fullPath);
        }
      }

      return files;
    };

    const jsonlFiles = findJsonlFiles(projectPath);

    for (const filePath of jsonlFiles) {
      const chat = parseChatFile(filePath, projectHash);
      if (chat) {
        chats.push(chat);
      }
    }
  }

  // Sort by updatedAt descending (newest first)
  return chats.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
}

/**
 * Watch the projects directory for changes and call the callback on updates.
 */
export function watchForChanges(callback: () => void): fs.FSWatcher | null {
  const projectsPath = getClaudeProjectsPath();

  if (!fs.existsSync(projectsPath)) {
    return null;
  }

  return fs.watch(projectsPath, { recursive: true }, () => {
    callback();
  });
}

/**
 * Get a relative time string (e.g., "2h ago", "3d ago").
 */
export function getRelativeTime(date: Date): string {
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffMins < 1) return 'just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;

  return date.toLocaleDateString();
}
