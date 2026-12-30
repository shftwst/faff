// One HTTP POST as data: where it goes, its headers in order, and its body.

export interface HttpPost {
  readonly url: string;
  readonly headers: readonly (readonly [string, string])[];
  readonly body: string;
}
