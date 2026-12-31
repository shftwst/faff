// Whether the operator has asked the program to stop. A long run checks between cases.

export interface Interruption {
  requested(): boolean;
}
