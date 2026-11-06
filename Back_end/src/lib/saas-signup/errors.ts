export class SignupFlowError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "SignupFlowError";
    this.status = status;
  }
}
