export class HubError extends Error {
  status: number;
  code: string;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "HubError";
    this.code = code;
    this.status = status;
  }
}
