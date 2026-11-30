// HTTP body cap. A 10–15 MB phone photo sent as base64 is about 20 MB of JSON.
// 28 MB leaves room for multipart wrappers without accepting unbounded uploads.
export const MAX_HTTP_BODY_BYTES = 28 * 1024 * 1024;
export const MAX_HTTP_BODY_MB = 28;
export const BODY_TOO_LARGE_MESSAGE =
  `The request is too large (over ${MAX_HTTP_BODY_MB} MB). A phone photo should be 15 MB or less. Reduce the size and retry.`;
