// Whether the browser importer has work that would be lost on reload: a selected file, edits or a conversion not yet saved.
let dirty = false;

/** Updates the importer's unsaved-work flag. */
export const setImportWorkDirty = (value: boolean): void => {
  dirty = value;
};

/** True while an import, prepare or conversion flow has unsaved work. */
export const hasUnsavedImportWork = (): boolean => dirty;
