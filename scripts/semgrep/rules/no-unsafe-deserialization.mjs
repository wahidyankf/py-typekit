// ruleid: no-unsafe-deserialization
export const first = (serial, text) => serial.unserialize(text);

// ok: no-unsafe-deserialization
export const second = (text) => JSON.parse(text);
