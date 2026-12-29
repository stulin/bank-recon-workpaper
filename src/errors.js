// Original implementation for bank-recon-workpaper. See LICENSE.

export class InputError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BankReconInputError';
    this.code = code;
  }
}

export function fail(code, message) {
  throw new InputError(code, message);
}
