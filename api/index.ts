import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServerlessApp } from '../server/serverlessApp.ts';

export const config = {
  api: {
    bodyParser: false,
  },
};

const app = createServerlessApp('Vercel');

export default function handler(req: IncomingMessage, res: ServerResponse) {
  return app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
}
