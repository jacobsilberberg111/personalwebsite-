/** Every fact on the page lives here. Nothing in this file is guessed. */

export const site = {
  url: "https://jacobsilberberg.cv",
  name: "Jacob Silberberg",
  title: "Jacob Silberberg",
  description:
    "15-year-old software engineer in Sydney. I build AI agents, and the apps around them.",
  email: "jacobsilberberg1@icloud.com",
  github: "https://github.com/jacobsilberberg111",
  x: { handle: "@jac0bIO", url: "https://x.com/jac0bIO" },
};

/** First day of daily Claude Code use, Sydney time. */
export const STREAK_START = "2025-10-21";

export const hero = [
  "i'm 15, i live in sydney, and i build ai agents.",
  "right now i'm the founding engineer at Stumbl, which makes software for people who run music festivals. i also work on the apps at RampRFID.",
];

export interface Project {
  name: string;
  line: string;
  /** Leave null when there is nothing public to open. The row renders as plain text. */
  href: string | null;
}

const gh = (path: string) => `https://github.com/${path}`;

export const projects: Project[] = [
  {
    name: "Margin",
    line: "an ai tutor inside an ipad notes app. it writes on the page with you, marks your working and tracks your weak spots",
    href: gh("jacobsilberberg111/math-app"),
  },
  {
    name: "MiniLink",
    line: "control a mac with no screen from any windows pc. 60fps video, over its own end-to-end encrypted link",
    href: gh("jacobsilberberg111/minilink"),
  },
  {
    name: "Slate",
    line: "a self-hosted workspace with an ai agent that can browse the web, take calls and run your pc. it asks before it acts",
    href: gh("jacobsilberberg111/slate-app"),
  },
  {
    name: "Prism",
    line: "a team of ai agents that builds roblox games with you. you brief the lead agent and it hands out the work",
    href: gh("jacobsilberberg111/prism-downloads"),
  },
  {
    name: "Electrode",
    line: "an ai tool that writes roblox code for kids who can't. i built and released it solo at 12: 100+ users, $1,000+ in revenue",
    href: null,
  },
];

export interface Hackathon {
  name: string;
  line: string;
  event: string;
  eventHref: string;
  date: string;
  result: string;
  mark: "aionapple" | "alloy";
  href: string | null;
}

export const hackathons: Hackathon[] = [
  {
    name: "Dialog",
    line: "tells people on dialysis what they can eat, without anything leaving the phone. built with Asher Flekser.",
    event: "AI On Apple Sydney Hackathon",
    eventHref: "https://luma.com/apple-ai-hackathon",
    date: "oct 2026",
    result: "won the community prize",
    mark: "aionapple",
    // The repo is jacobsilberberg111/Filter and it is private. Add the link once it is public.
    href: null,
  },
  {
    name: "tensquared",
    line: "a claude agent that teaches a robot arm new skills. i built the ui, the platform, and the layer between the agent and the robot.",
    event: "Alloy Robotics | OpenAI Physical AI Hackathon",
    eventHref: "https://luma.com/0q4dr875",
    date: "dec 2026",
    result: "finalist",
    mark: "alloy",
    href: gh("IssyPro101/tensquared"),
  },
];

export const experience = [
  { years: "feb 2026 – now", company: "Stumbl", role: "founding engineer" },
  { years: "nov 2025 – now", company: "RampRFID", role: "full-stack software engineer" },
  { years: "2022 – 2023", company: "Electrode", role: "founder and developer" },
];
