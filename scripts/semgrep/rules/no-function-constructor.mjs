// ruleid: no-function-constructor
export const first = (text) => new Function(text);

// ruleid: no-function-constructor
export const second = (text) => Function(text);

// ok: no-function-constructor
export const third = (text) => text.length;
