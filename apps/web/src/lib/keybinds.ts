export type KeybindGroup = {
  title: string;
  entries: { keys: string; description: string }[];
};

export const KEYBIND_GROUPS: KeybindGroup[] = [
  {
    title: "Navigation",
    entries: [
      { keys: "⌘K / Ctrl+K", description: "Open command palette" },
      { keys: "g then h", description: "Go to Home" },
      {
        keys: "g then 1-9 / Alt+1-9",
        description: "Jump to Nth active project",
      },
      { keys: "?", description: "Show this cheatsheet" },
    ],
  },
  {
    title: "Create",
    entries: [
      { keys: "C", description: "New project" },
      { keys: "c", description: "New task (board) / new page (docs)" },
      { keys: "V", description: "Draft tasks with AI" },
    ],
  },
  {
    title: "Board",
    entries: [
      { keys: "/", description: "Focus task search" },
      { keys: "↑ ↓ ← →", description: "Move between cards" },
      { keys: "Shift + arrows", description: "Extend card selection" },
      { keys: "Enter / e", description: "Open focused card" },
      { keys: "x", description: "Select focused card" },
      { keys: "m", description: "Move to milestone" },
      { keys: "a", description: "Set assignee" },
      { keys: "p", description: "Set priority" },
      { keys: "d", description: "Set due date" },
      { keys: "l", description: "Toggle labels" },
      { keys: "Esc", description: "Clear card selection" },
    ],
  },
  {
    title: "Task",
    entries: [{ keys: "⌘. / Ctrl+.", description: "Copy task ID" }],
  },
];
