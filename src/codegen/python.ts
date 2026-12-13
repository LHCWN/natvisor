// JSON and Python share most string escapes. Explicitly encode Unicode code
// points as Python escapes so Python source needs no raw input bytes.
export function literal(text: string): string {
  let result = '"';
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    if (character === '"' || character === "\\") result += "\\" + character;
    else if (code >= 32 && code <= 126) result += character;
    else if (code <= 0xffff) result += "\\u" + code.toString(16).padStart(4, "0");
    else result += "\\U" + code.toString(16).padStart(8, "0");
  }
  return result + '"';
}

export class Python {
  readonly #lines: string[] = [];
  #level = 0;

  line(text = ""): void {
    this.#lines.push(text ? "    ".repeat(this.#level) + text : "");
  }

  block(header: string, body: () => void): void {
    this.line(header + ":");
    this.#level++;
    body();
    this.#level--;
  }

  source(text: string): void {
    this.#lines.push(text.trim());
    this.line();
  }

  toString(): string {
    return this.#lines.join("\n").trimEnd() + "\n";
  }
}
