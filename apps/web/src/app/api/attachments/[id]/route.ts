// Descarga de un adjunto (TRD §12).
import { server } from "../../../../server/services";

export const GET = async (request: Request, { params }: { params: Promise<{ id: string }> }) =>
  server().attachments.download(request, (await params).id);
