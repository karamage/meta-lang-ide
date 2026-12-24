import { currentUser } from "../web/session";

export function price(seats: number): number {
  const base = 1200 * seats;
  return currentUser().isStaff ? 0 : base;
}
