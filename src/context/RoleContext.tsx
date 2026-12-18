import React, { createContext, useContext, useState } from 'react';
import { readPref, writePref } from '../utils/storage.js';
import { UserRole, RoleDefinition } from '../../shared/types.js';
import { ROLE_DEFINITIONS, isPageAllowed, isUserRole } from '../../shared/roles.js';

export { ROLE_DEFINITIONS };

/**
 * December 2026: the role comes from the signed-in account and is enforced by the server.
 * Administrators can additionally preview another role's menu ("View as"); that preview only
 * changes what the menu shows, never what the server allows.
 */
interface RoleContextType {
  /** The role of the signed-in account (what the server enforces). */
  accountRole: UserRole;
  /** The role whose menu is shown: the account role, or an administrator's preview. */
  role: UserRole;
  /** Administrators only: preview another role's menu. */
  setRole: (r: UserRole) => void;
  activeRoleDef: RoleDefinition;
  availableRoles: RoleDefinition[];
  isNavAllowed: (navItemId: string) => boolean;
  isAdmin: boolean;
  /** May change department definitions and resource assignments (admin, finance). */
  canEditDepartments: boolean;
}

const RoleContext = createContext<RoleContextType | null>(null);

export const RoleProvider: React.FC<{ accountRole?: UserRole; children: React.ReactNode }> = ({
  accountRole = 'admin',
  children
}) => {
  const [preview, setPreview] = useState<UserRole>(() => {
    const saved = readPref('aws_costlens_user_role');
    return isUserRole(saved) ? saved : 'admin';
  });

  const isAdmin = accountRole === 'admin';
  const role: UserRole = isAdmin ? preview : accountRole;

  const setRole = (r: UserRole) => {
    if (!isAdmin || !isUserRole(r)) return;
    setPreview(r);
    writePref('aws_costlens_user_role', r);
  };

  return (
    <RoleContext.Provider
      value={{
        accountRole,
        role,
        setRole,
        activeRoleDef: ROLE_DEFINITIONS[role],
        availableRoles: Object.values(ROLE_DEFINITIONS),
        isNavAllowed: (navItemId: string) => isPageAllowed(role, navItemId),
        isAdmin,
        canEditDepartments: accountRole === 'admin' || accountRole === 'finance'
      }}
    >
      {children}
    </RoleContext.Provider>
  );
};

export function useRole(): RoleContextType {
  const ctx = useContext(RoleContext);
  if (!ctx) {
    return {
      accountRole: 'admin',
      role: 'admin',
      setRole: () => {},
      activeRoleDef: ROLE_DEFINITIONS.admin,
      availableRoles: Object.values(ROLE_DEFINITIONS),
      isNavAllowed: () => true,
      isAdmin: true,
      canEditDepartments: true
    };
  }
  return ctx;
}
