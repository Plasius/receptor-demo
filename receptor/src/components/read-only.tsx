"use client";

import { createContext, useContext } from "react";

/**
 * Read-only CMS session (the "Megtekintő" role — e.g. management): every
 * page is visible, nothing can be changed. The server refuses every write for
 * this role anyway (each action checks a manage* permission); this context
 * only greys out the controls so nobody clicks into an error. Button and
 * Switch read it; a Button that only shows something passes `readOnlySafe`.
 */
const ReadOnlyContext = createContext(false);

export function ReadOnlyProvider({ readOnly, children }: { readOnly: boolean; children: React.ReactNode }) {
  return <ReadOnlyContext.Provider value={readOnly}>{children}</ReadOnlyContext.Provider>;
}

export function useReadOnly(): boolean {
  return useContext(ReadOnlyContext);
}

export const READ_ONLY_TITLE = "Csak megtekintési jogod van";
