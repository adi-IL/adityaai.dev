import type { ApiRequest, ApiResponse } from '../lib/http.js';
import { handleHealth } from '../lib/handlers/health.js';

export default function handler(req: ApiRequest, res: ApiResponse) {
  handleHealth(req, res);
}
