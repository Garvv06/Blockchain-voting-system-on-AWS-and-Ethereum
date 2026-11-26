export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code || "ERROR";
  }
}

export const badRequest = (msg, code = "BAD_REQUEST") => new HttpError(400, msg, code);
export const unauthorized = (msg = "Not signed in") => new HttpError(401, msg, "UNAUTHORIZED");
export const forbidden = (msg = "Admins only") => new HttpError(403, msg, "FORBIDDEN");
export const notFound = (msg = "Not found") => new HttpError(404, msg, "NOT_FOUND");
export const conflict = (msg, code = "CONFLICT") => new HttpError(409, msg, code);

export class ConditionFailed extends Error {}

// Turn a reverted contract call into a readable message.
export function chainErrorMessage(err, contract) {
  try {
    const data = err?.data || err?.info?.error?.data || err?.error?.data;
    if (data && contract) {
      const parsed = contract.interface.parseError(data);
      if (parsed) return parsed.name;
    }
  } catch {
    /* ignore */
  }
  if (err?.revert?.name) return err.revert.name;
  return err?.shortMessage || err?.reason || err?.message || "Blockchain error";
}
