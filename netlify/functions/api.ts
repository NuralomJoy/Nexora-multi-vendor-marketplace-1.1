import { connectLambda } from '@netlify/blobs';
import serverless from 'serverless-http';
import { createServerlessApp } from '../../server/serverlessApp.ts';

const app = createServerlessApp('Netlify');

const serverlessHandler = serverless(app, {
  binary: ['image/*', 'multipart/form-data', 'application/octet-stream'],
});

export const handler = async (
  event: Record<string, unknown>,
  context: Record<string, unknown>
) => {
  if (event && typeof event === 'object' && 'blobs' in event && event.blobs) {
    connectLambda(event as unknown as Parameters<typeof connectLambda>[0]);
  }
  return serverlessHandler(event, context);
};
