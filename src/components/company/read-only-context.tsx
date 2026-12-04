'use client'

import { createContext, useContext } from 'react'

// Whether the signed-in user may work on the active company. False for a
// VIEWER and in the platform-admin "ver como" mode: mutating UI is hidden or
// disabled. The server actions still check MANAGE on their own (defence in depth).

const CanManageContext = createContext<boolean>(true)

export function CanManageProvider({ value, children }: { value: boolean; children: React.ReactNode }) {
  return <CanManageContext.Provider value={value}>{children}</CanManageContext.Provider>
}

/** True when the active company may be modified from the UI. */
export function useCanManage(): boolean {
  return useContext(CanManageContext)
}
