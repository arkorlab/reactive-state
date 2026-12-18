import { PERSONAL } from './personal-entry.ts';

/**
 * The expiries of users' personal views (`expireKept`), as an evaluation is held to them: how many
 * were made, and by which each user was expired last, of `PERSONAL.all` users at most — past them,
 * every user as of the last — so that an evaluation under way as its user is expired, which may
 * have read what the expiry was of, keeps nothing (`since`).
 */
export class Expiries {
  /** How many expiries were made: what an evaluation notes as it begins (`count`). */
  #count = 0;
  /** The expiry each user was expired by last, of `PERSONAL.all` users at most. */
  readonly #by = new Map<string, number>();
  /** The expiry every user was expired by, past that many users: 0 of none. */
  #all = 0;

  /** How many expiries were made. */
  get count(): number {
    return this.#count;
  }

  /** Notes an expiry of `user`. */
  expire(user: string): void {
    this.#count += 1;
    this.#by.set(user, this.#count);
    if (this.#by.size > PERSONAL.all) {
      this.#by.clear();
      this.#all = this.#count;
    }
  }

  /** Whether `user` was expired since an evaluation began, when `count` expiries had been made. */
  since(user: string, count: number): boolean {
    return Math.max(this.#by.get(user) ?? 0, this.#all) > count;
  }
}
