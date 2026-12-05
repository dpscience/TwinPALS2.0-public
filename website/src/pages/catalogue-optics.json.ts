import { readComparison } from '../data/optical-comparison';

export function GET() {
  return new Response(JSON.stringify(readComparison()), {
    headers: { 'Content-Type': 'application/json' },
  });
}
