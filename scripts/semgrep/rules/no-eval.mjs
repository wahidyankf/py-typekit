// ruleid: no-eval
export const first = (text) => eval(text);

// ok: no-eval
export const second = (text) => JSON.parse(text);
