import type { ApiRequest, ApiResponse } from '../lib/http.js';
import { handleVitals } from '../lib/handlers/vitals.js';

export default async function handler(req: ApiRequest, res: ApiResponse) {
  await handleVitals(req, res);
}
