export interface User {
  isStaff: boolean;
}

export function currentUser(): User {
  return { isStaff: false };
}
