import { EMBEDDED_PNGS, pngResponse } from '../../../../../backend/embedded-pngs.js';

export const runtime = 'nodejs';

export function GET() {
  return pngResponse(EMBEDDED_PNGS.iconMaskable512);
}
