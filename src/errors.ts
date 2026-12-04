// One error type for every expected failure (bad input, bad config, integrity
// problems). The CLI prints these as a single readable line instead of a stack trace.
export class SpectrumLensError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "SpectrumLensError";
    this.code = code;
  }
}

export function fail(code: string, message: string): never {
  throw new SpectrumLensError(code, message);
}
