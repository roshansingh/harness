// Gives every sentence on a page a number, so the model can point at the exact words it means.
// Our code can then copy those words from the page, instead of trusting the model to.

export type Sentence = { start: number; end: number }; // where it is in the text; `end` is just past it

// Words whose full stop doesn't end a sentence. Node's splitter breaks after all of these.
const ABBREVIATION =
  /(?:^|[\s("'])(?:Dr|Mr|Mrs|Ms|Prof|St|vs|etc|e\.g|i\.e|Fig|No|Inc|Ltd|Co|U\.S|U\.K|[A-Z])\.\s*$/;

const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });

export function splitSentences(text: string): Sentence[] {
  const sentences: Sentence[] = [];

  const add = (from: number, to: number) => {
    const raw = text.slice(from, to);
    if (!/[\p{L}\p{N}]/u.test(raw)) return; // no words, such as the line under a table's heading
    const start = from + (raw.length - raw.trimStart().length);
    sentences.push({ start, end: start + raw.trim().length });
  };

  // Headings and table rows have no full stop, so a line break always ends a sentence.
  for (const line of text.matchAll(/[^\n]+/g)) {
    let from = 0;
    let to = 0;
    for (const { segment } of segmenter.segment(line[0])) {
      to += segment.length;
      if (ABBREVIATION.test(line[0].slice(from, to))) continue; // join it to the next piece
      add(line.index + from, line.index + to);
      from = to;
    }
    add(line.index + from, line.index + to);
  }
  return sentences;
}

// Puts [s1], [s2]... in front of the sentences, and leaves the rest as it was.
// The "s" keeps our numbers apart from a page's own footnotes, like [1].
export function numberSentences(text: string): string {
  let numbered = "";
  let from = 0;
  for (const [i, { start }] of splitSentences(text).entries()) {
    numbered += `${text.slice(from, start)}[s${i + 1}] `;
    from = start;
  }
  return numbered + text.slice(from);
}

// Shortens a long page, at the end of a sentence. `total` is how many sentences the whole page has.
export function cutPage(text: string, maxChars: number): { text: string; total: number } {
  const sentences = splitSentences(text);
  const total = sentences.length;
  if (text.length <= maxChars) return { text, total };
  const last = sentences.findLast((s) => s.end <= maxChars);
  return { text: text.slice(0, last?.end ?? maxChars), total };
}
