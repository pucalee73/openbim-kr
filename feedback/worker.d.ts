export interface Feedback {
  kind: 'bug' | 'idea' | 'question';
  text: string;
  contact: string;
  info: [string, string][];
  image: string | null;
}
export const KINDS: Record<Feedback['kind'], string>;
export const LIMITS: Record<'text' | 'contact' | 'info' | 'image' | 'body', number>;
export function plain(s: string): string;
export function readFeedback(x: unknown): Feedback | null;
export function issueOf(f: Feedback, imageUrl: string | null): { title: string; body: string; labels: string[] };
declare const worker: { fetch(request: Request, env: Record<string, unknown>): Promise<Response> };
export default worker;
