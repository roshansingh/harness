// Turn HTML into plain text. It's rough, but models cope well with slightly messy text.

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", euro: "€",
  middot: "·", bull: "•", rarr: "→", larr: "←", times: "×", deg: "°", pound: "£", copy: "©", reg: "®", trade: "™",
};

export function htmlToText(html: string): string {
  // Many pages mark their main content. Using it skips menus and sidebars.
  const main = html.match(/<main\b[\s\S]*<\/main>/i)?.[0] ?? html;

  return main
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|svg|head|nav|footer)\b[\s\S]*?<\/\1>/gi, "") // not content
    .replace(/<\/(p|div|section|article|h[1-6]|li|tr|ul|ol|table)>|<br\b[^>]*>/gi, "\n") // line breaks
    .replace(/<\/t[dh]>/gi, " | ") // keep table cells apart
    .replace(/<[a-z!/][^>]*>/gi, "") // every other tag
    .replace(/&(#x[\da-f]+|#\d+|\w+);/gi, decodeEntity)
    .replace(/[^\S\n]+/g, " ") // squeeze spaces
    .replace(/ ?\n\s*/g, "\n") // drop blank lines
    .trim();
}

// "&amp;" becomes "&", and "&#39;" becomes "'".
function decodeEntity(whole: string, name: string): string {
  if (!name.startsWith("#")) return ENTITIES[name] ?? whole;
  const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
  return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
}
