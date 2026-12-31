// Claude Code's names for its tools, and for the tools of an MCP server.

import type { ToolVocabulary } from "../../../domain/session/tool-vocabulary.ts";

const BUILT_IN = ["Read", "Write", "Edit", "Glob", "Grep", "Bash", "Agent", "Skill", "TaskCreate", "TaskUpdate", "TaskList", "TaskGet"] as const;

const serverTool = (server: string, tool: string): string => `mcp__${server}__${tool}`;

/** What a session may use without asking: the built-in tools faff needs, and every tool of the tracker's server. */
export const allowedTools = (trackerServer: string): string => [...BUILT_IN, serverTool(trackerServer, "*")].join(",");

export const claudeCodeTools = (trackerServer: string): ToolVocabulary => ({
  shell: ["Bash"],
  // Claude Code called its dispatch tool Task before it called it Agent, and stored runs hold both.
  dispatch: ["Agent", "Task"],
  fileRead: ["Read"],
  taskBookkeeping: ["TaskCreate", "TaskUpdate", "TaskList", "TaskGet"],
  trackerReads: ["get_issue", "list_comments", "list_issues"].map((tool) => serverTool(trackerServer, tool)),
});
