export interface ShowcaseTab {
  id: string;
  label: string;
  image: string;
  alt: string;
  caption: string;
}

export interface AgentLogo {
  id: string;
  name: string;
  url: string;
}

export interface CapabilityItem {
  id: string;
  title: string;
  summary: string;
}

export interface FeatureCardData {
  id: string;
  label: string;
  title: string;
  body: string;
  metaTag: string;
  image: string;
  alt: string;
  darkArt?: boolean;
  flip?: boolean;
}

export interface BeforeAfterStep {
  id: string;
  title: string;
  summary: string;
  chipLabel: string;
}

export interface KeyNumberBar {
  oursLabel: string;
  oursPct: number;
  baseLabel: string;
  baseName: string;
}

export interface KeyNumberItem {
  id: string;
  value: string;
  label: string;
  detail: string;
  bar?: KeyNumberBar;
  pills?: string[];
}

export interface InstallMethod {
  id: string;
  label: string;
  command: string;
  noteBefore: string;
  noteCode: string;
  noteAfter: string;
}

export interface FaqItem {
  question: string;
  answer: string;
}

export const HERO_CLI_COMMAND = "npx -y take-my-browser install --skill";

export const REPO_URL = "https://github.com/khanhle1406/take-my-browser";

export const HERO_SHOWCASE_TABS: ShowcaseTab[] = [
  {
    id: "live-chrome",
    label: "Live Chrome",
    image: "./assets/hero-live-chrome.jpg",
    alt: "Real Chrome window showing a clean App QA tab group and an agent pointer near interactive controls",
    caption: "Runs inside your signed-in Chrome. Cookies and sessions stay intact.",
  },
  {
    id: "tab-groups",
    label: "Tab Groups",
    image: "./assets/how-it-works-isolation.png",
    alt: "Colored Chrome Tab Groups keeping personal tabs untouched while isolating agent tabs",
    caption: "Agent tabs stay in their own colored group. Your tabs stay untouched.",
  },
  {
    id: "one-call",
    label: "One-Call Flow",
    image: "./assets/how-it-works-workflow.png",
    alt: "Workflow diagram showing one script reading updates and acting cleanly",
    caption: "Clicks, forms, and exports finish in one single run.",
  },
  {
    id: "architecture",
    label: "Local Bridge",
    image: "./assets/how-it-works-architecture.png",
    alt: "Direct local bridge connecting your coding agent directly to a real Chrome tab",
    caption: "100% local on your machine. Zero cloud servers.",
  },
];

export const CLIENT_LOGOS: AgentLogo[] = [
  { id: "claude", name: "Claude Code", url: "https://claude.com/product/claude-code" },
  { id: "codex", name: "Codex", url: "https://openai.com/codex/" },
  { id: "cursor", name: "Cursor", url: "https://cursor.com/" },
  { id: "antigravity", name: "Antigravity", url: "https://antigravity.google/" },
  { id: "windsurf", name: "Windsurf", url: "https://windsurf.com/" },
];

export const CAPABILITIES_DRUM: CapabilityItem[] = [
  { id: "real-chrome", title: "Your real Chrome", summary: "Logins, cookies, and extensions ready" },
  { id: "stays-signed-in", title: "Zero cold restarts", summary: "No blank Playwright browser downloads" },
  { id: "leaves-tabs-alone", title: "Isolated tab groups", summary: "Never touches or closes your open tabs" },
  { id: "clean-page-map", title: "Compact page map", summary: "Numbered controls instead of raw HTML" },
  { id: "one-run", title: "Full flow in 1 turn", summary: "Clicks, loops, and exports in one call" },
  { id: "parallel-tabs", title: "Parallel tabs", summary: "Reads up to 10 pages side by side" },
  { id: "tricky-forms", title: "Modern web apps", summary: "Handles Shadow DOM, modals, and uploads" },
  { id: "saves-files", title: "Local file output", summary: "Saves screenshots and JSON straight to disk" },
  { id: "pauses-safely", title: "Safe login handoff", summary: "Pauses cleanly at 2FA or CAPTCHA" },
  { id: "open-source", title: "Local & MIT free", summary: "Runs offline with zero cloud accounts" },
];

export const FEATURE_CARDS: FeatureCardData[] = [
  {
    id: "real-chrome",
    label: "Your browser",
    title: "No extra browser to download.",
    body: "Connects straight to your open Chrome — cookies, OAuth sessions, and DevTools work from the first click.",
    metaTag: "Signed-in from click one",
    image: "./assets/how-it-works-architecture.png",
    alt: "Diagram showing an AI agent connecting locally to your running Chrome browser",
    darkArt: true,
  },
  {
    id: "one-run",
    label: "One continuous call",
    title: "One run instead of twenty turns.",
    body: "Multi-step clicks, waits, and file exports execute in a single script instead of pausing after every action.",
    metaTag: "Up to 5 min per run",
    image: "./assets/how-it-works-workflow.png",
    alt: "Illustration of one combined browser run replacing separate slow round-trips",
    flip: true,
  },
];

export const ISOLATION_HIGHLIGHTS = [
  {
    title: "Colored tab groups",
    body: "Agent tabs stay neatly grouped under one label.",
  },
  {
    title: "Your tabs stay safe",
    body: "Personal tabs and windows are never touched.",
  },
  {
    title: "Clean 2FA handoff",
    body: "Pauses automatically when a login or CAPTCHA appears.",
  },
];

export const BEFORE_AFTER_STEPS: BeforeAfterStep[] = [
  {
    id: "usual-way",
    title: "The usual way",
    summary: "Launches a blank browser with no logins and dumps raw HTML every turn.",
    chipLabel: "Before",
  },
  {
    id: "real-chrome",
    title: "Your real Chrome",
    summary: "Attaches to your open Chrome inside its own colored Tab Group.",
    chipLabel: "Step 1 of 3",
  },
  {
    id: "clean-outline",
    title: "Clean page outline",
    summary: "Reads only interactive controls, cutting input tokens in half.",
    chipLabel: "Step 2 of 3",
  },
  {
    id: "one-fast-run",
    title: "One fast run",
    summary: "Finishes the flow, saves files locally, and closes temp tabs.",
    chipLabel: "Step 3 of 3",
  },
];

export const KEY_NUMBERS: KeyNumberItem[] = [
  {
    id: "speed",
    value: "3.8×",
    label: "Faster browser actions",
    detail: "Real multi-page Chrome workflow on the same AI model.",
    bar: {
      oursLabel: "3.48s",
      oursPct: 26,
      baseLabel: "13.21s",
      baseName: "Baseline",
    },
  },
  {
    id: "tokens",
    value: "-52%",
    label: "Fewer tokens used",
    detail: "Compact outlines replace raw HTML dumps and full PNGs.",
    bar: {
      oursLabel: "306k",
      oursPct: 48,
      baseLabel: "636k",
      baseName: "Baseline",
    },
  },
  {
    id: "local",
    value: "$0",
    label: "100% local & free",
    detail: "Runs on your machine. No cloud fees, no API keys.",
    pills: ["100/100 score", "0 cloud servers", "MIT license"],
  },
];

export const INSTALL_METHODS: InstallMethod[] = [
  {
    id: "any",
    label: "Any MCP",
    command: "npx -y take-my-browser config --profile auto",
    noteBefore: "Prints standard ",
    noteCode: "MCP JSON",
    noteAfter: " for any agent or IDE (Windsurf, Copilot, Cline, Zed, custom clients).",
  },
  {
    id: "claude",
    label: "Claude Code",
    command: "npx -y take-my-browser install --client claude_code --write --skill --profile auto",
    noteBefore: "Registers ",
    noteCode: "Claude Code",
    noteAfter: " in compact mode (-75% tool schema) and installs the skill bundle.",
  },
  {
    id: "codex",
    label: "Codex",
    command: "npx -y take-my-browser install --client codex --skill --profile auto",
    noteBefore: "Installs the skill & extension ",
    noteCode: "v0.8.0",
    noteAfter: ". Run config --client codex to print the TOML block.",
  },
  {
    id: "cursor",
    label: "Cursor",
    command: "npx -y take-my-browser install --client cursor --write --skill",
    noteBefore: "Writes the local bridge into ",
    noteCode: "~/.cursor/mcp.json",
    noteAfter: " and adds the Cursor browser rule.",
  },
  {
    id: "antigravity",
    label: "Antigravity",
    command: "npx -y take-my-browser install --client antigravity --write --skill",
    noteBefore: "Installs extension ",
    noteCode: "v0.8.0",
    noteAfter: ", backs up your config, and wires the full skill & rules.",
  },
  {
    id: "opencode",
    label: "OpenCode",
    command: "npx -y take-my-browser config --client opencode --profile auto",
    noteBefore: "Prints compact local config for ",
    noteCode: "OpenCode",
    noteAfter: " ready out of the box.",
  },
];

export const FAQ_ITEMS: FaqItem[] = [
  {
    question: "Which AI agents does it work with?",
    answer:
      "Any agent with local MCP support — Claude Code, Codex, Cursor, Antigravity, Windsurf, Copilot, OpenCode, or your own custom client.",
  },
  {
    question: "Can the agent touch my personal tabs?",
    answer:
      "No. It works inside its own labeled Chrome Tab Group and leaves all your open tabs untouched.",
  },
  {
    question: "Why not Playwright MCP?",
    answer:
      "Playwright launches a blank extra browser with no cookies and heavy DOM dumps. This uses your real Chrome with half the tokens.",
  },
  {
    question: "What happens on 2FA or CAPTCHAs?",
    answer:
      "It never bypasses security prompts. It pauses cleanly for you to finish sign-in, then resumes.",
  },
  {
    question: "Does any data leave my computer?",
    answer:
      "Never. It is 100% local, MIT open-source software running directly on Node.js and Chrome.",
  },
  {
    question: "How do I connect Chrome?",
    answer:
      "Open chrome://extensions, turn on Developer mode, click Load unpacked, and select ~/.local/share/browser-use/extension.",
  },
];
