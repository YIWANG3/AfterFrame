// What a LUT and its group are called in the panel. The user's go by their files; the app's own
// (../builtIn/list.mjs) are said in the app's language, by the id a saved edit has too.

const BUILT_IN = /^builtin:/;

export const isBuiltIn = ({ id }) => BUILT_IN.test(id);

/** `lut`: one of the library, or a document's: { id, name }. */
export const lutName = (lut, t) => (isBuiltIn(lut) ? t(`builtIn.names.${lut.id.replace(BUILT_IN, "")}`, { defaultValue: lut.name }) : lut.name);

/** `lut`: one of the library. "" for one that is in none. */
export const lutGroup = (lut, t) => (isBuiltIn(lut) ? t(`builtIn.groups.${lut.group}`) : lut.group);
