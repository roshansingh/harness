// What the agent has collected in one run: the pages it read, and the quotes it saved from them.
import { type Sentence, splitSentences } from "./sentences.ts";

export type Page = {
  number: number;
  url: string;
  title?: string;
  publishedAt?: string;
  text: string; // exactly what the model saw, without our sentence numbers
};
export type Quote = {
  number: number;
  page: number;
  from: number; // the first and last sentence, counting from 1
  to: number;
  text: string; // copied from the page by our code
  claim: string; // what the model says it shows. Nobody has checked that yet
};
// A quote with enough about its page to cite it.
export type QuoteWithPage = Quote & Pick<Page, "url" | "title" | "publishedAt">;

export class Notes {
  readonly pages: Page[] = [];
  readonly quotes: Quote[] = [];
  private readonly sentences: Sentence[][] = []; // for each page
  private readonly maxQuoteChars: number;

  constructor(maxQuoteChars: number) {
    this.maxQuoteChars = maxQuoteChars;
  }

  // The addresses of the pages we know were really read.
  get sources(): string[] {
    return [...new Set(this.pages.map((p) => p.url))];
  }

  get citable(): QuoteWithPage[] {
    return this.quotes.map((quote) => {
      const { url, title, publishedAt } = this.pages[quote.page - 1];
      return { ...quote, url, title, publishedAt };
    });
  }

  // Pages the agent read but hasn't quoted.
  get unquoted(): number[] {
    return this.pages.map((p) => p.number).filter((n) => !this.quotes.some((q) => q.page === n));
  }

  addPage(page: Omit<Page, "number">): Page {
    const added = { number: this.pages.length + 1, ...page };
    this.pages.push(added);
    this.sentences.push(splitSentences(page.text));
    return added;
  }

  // The model only says where the quote is. We copy the words, so they can't be made up.
  addQuote({ page, from, to, claim }: Pick<Quote, "page" | "from" | "to" | "claim">): { quote: Quote; isNew: boolean } {
    if (this.pages.length === 0) throw new Error("You haven't read any pages yet");
    const source = this.pages[page - 1];
    if (!source) throw new Error(`There is no page ${page}. Pages go from 1 to ${this.pages.length}`);

    const sentences = this.sentences[page - 1];
    if (from > to) throw new Error(`"from" must come before "to"`);
    if (from < 1 || to > sentences.length) throw new Error(`Page ${page} has sentences 1 to ${sentences.length}`);

    const text = source.text.slice(sentences[from - 1].start, sentences[to - 1].end);
    if (text.length > this.maxQuoteChars) {
      throw new Error(`That's ${text.length} characters, and the limit is ${this.maxQuoteChars}. Pick fewer sentences`);
    }

    const same = this.quotes.find((q) => q.page === page && q.from === from && q.to === to && q.claim === claim);
    if (same) return { quote: same, isNew: false };
    const quote = { number: this.quotes.length + 1, page, from, to, text, claim };
    this.quotes.push(quote);
    return { quote, isNew: true };
  }
}
