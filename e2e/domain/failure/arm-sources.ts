// The failures the arm sources port returns, and their words. They are kept in the domain so that a use case's own
// error, which an inbound port declares, can carry one as its cause.

export interface ArmSourcesError {
  readonly kind: "source-unreadable";
  readonly path: string;
  readonly detail: string;
}

export const describeArmSourcesError = (error: ArmSourcesError): string => `${error.path}, which the arm runs, could not be read (${error.detail})`;
