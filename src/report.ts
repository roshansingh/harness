// Stage 4: turn the findings into a report whose links we can vouch for.
import type { Research } from "./agent.ts";
import { chatChecked } from "./checked.ts";
import type { Message } from "./llm.ts";
import type { Plan } from "./plan.ts";

const INSTRUCTIONS = `You write research reports in markdown, for a reader who hasn't seen the
research. You get a goal, the questions, a researcher's findings, and a numbered list of sources.

- Start with a # title, then a short summary that answers the goal directly.
- Then cover the questions, each under its own ## heading. Use a table if it makes a comparison
  easier. Finish with a section on what is uncertain or couldn't be found.
- Use only facts from the findings. Don't add anything from your own knowledge.
- After each fact, cite its source by number, like [2]. For two sources, write [2][5].
- Never write URLs. If a finding's URL isn't in the source list, leave that finding out.
- Don't add a list of sources at the end. That gets added for you.`;

export async function writeReport(plan: Plan, { findings, sources }: Research): Promise<string> {
  const numberedSources = sources.map((url, i) => `[${i + 1}] ${url}`).join("\n");
  const messages: Message[] = [
    { role: "system", content: INSTRUCTIONS },
    {
      role: "user",
      content: [
        `Goal: ${plan.goal}`,
        `Questions:\n${plan.questions.join("\n")}`,
        `Findings:\n${findings}`,
        `Sources:\n${numberedSources}`,
      ].join("\n\n"),
    },
  ];

  const draft = await chatChecked(messages, (text) => checkCitations(text, sources.length));
  return addLinks(draft, sources);
}

// The model can only cite by number, so a made-up source is easy to catch.
export function checkCitations(draft: string, sourceCount: number): string {
  if (/https?:\/\//.test(draft)) throw new Error("the report must not contain URLs");
  if (/\[\d+\s*[,–-]/.test(draft)) throw new Error("write several citations as [1][2], not [1, 2]");

  const cited = citedNumbers(draft);
  if (cited.length === 0) throw new Error("the report has no citations");

  const unknown = cited.filter((n) => n < 1 || n > sourceCount);
  if (unknown.length > 0) {
    throw new Error(`there is no source ${unknown.join(", ")}; sources go from 1 to ${sourceCount}`);
  }
  return draft;
}

// Our code writes every link, using the pages the agent really opened.
export function addLinks(draft: string, sources: string[]): string {
  const body = draft.replace(/\[(\d+)\]/g, (_, n) => `[[${n}]](${sources[Number(n) - 1]})`);
  const list = citedNumbers(draft).map((n) => `- [${n}] <${sources[n - 1]}>`);
  return `${body.trim()}\n\n## Sources\n\n${list.join("\n")}\n`;
}

function citedNumbers(text: string): number[] {
  const numbers = [...text.matchAll(/\[(\d+)\]/g)].map((match) => Number(match[1]));
  return [...new Set(numbers)].sort((a, b) => a - b);
}
