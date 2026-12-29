/** Tiny class-name joiner (clsx-lite) so components stay dependency-free. */
export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ")
}
