/**
 * The time a page was requested, for server components. They render once per request, so
 * reading the clock is safe there; the value is handed to the client component as a prop so
 * that due dates ("2 days overdue") read the same in the server's HTML and in the browser's
 * first render. After that the browser keeps its own clock (lib/use-now.ts).
 */
export function requestTime(): number {
  return Date.now();
}
