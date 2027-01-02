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
export function numberSentences(text: string, maxChars: number): { text: string; shown: number; total: number } {
  const sentences = splitSentences(text);
  const fits = sentences.filter((s) => s.end <= maxChars).length;
  const shown = Math.min(Math.max(fits, 1), sentences.length); // always show something
  // When everything fits, keep what comes after the last sentence too.
  const end = Math.min(shown === sentences.length ? text.length : sentences[shown - 1].end, maxChars);

  let numbered = "";
  let from = 0;
  for (const [i, { start }] of sentences.slice(0, shown).entries()) {
    numbered += `${text.slice(from, start)}[s${i + 1}] `;
    from = start;
  }
  return { text: numbered + text.slice(from, end), shown, total: sentences.length };
}
